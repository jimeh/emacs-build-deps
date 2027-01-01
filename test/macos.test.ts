import { beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, mkdtemp, readlink, realpath, rm, symlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { checkFiles, collectFiles, relocatePkgConfig } from "../src/build/files.ts";
import { hostPlatform, unpackTools } from "../src/build/build.ts";
import { inspectArchive } from "../src/build/macos/archives.ts";
import { checkAvailability } from "../src/build/macos/availability.ts";
import { inspectLibraries, type LibraryReport, relocate } from "../src/build/macos/libraries.ts";
import { sandbox, withShortPath } from "../src/build/macos/sandbox.ts";
import {
  describeToolchain,
  findToolchain,
  targetFlags,
  type Toolchain,
} from "../src/build/macos/toolchain.ts";
import { attempt, capture, run } from "../src/build/run.ts";
import { makeRecipe, temporaryDirectory, writeFiles } from "./helpers.ts";

// Many of these tests start the compiler several times, and the runner of CI for Intel can
// need more than the default of five seconds for that.
setDefaultTimeout(60_000);

const target = "12.0";

describe.skipIf(process.platform !== "darwin")("macOS", () => {
  let toolchain: Toolchain;
  let arch: string;
  let work: string;
  let root: string;

  beforeAll(async () => {
    toolchain = await findToolchain();
    arch = hostPlatform().replace("macos-", "");
  });

  beforeEach(async () => {
    work = await realpath(await temporaryDirectory());
    root = join(work, "root");
    await mkdir(join(root, "lib"), { recursive: true });
  });

  /** Compiles a library, and finishes it as a build does. */
  async function compile(
    file: string,
    code: string,
    options: { flags?: string[]; target?: string } = {},
  ): Promise<string> {
    const library = join(root, "lib", file);
    const source = join(work, `${file}.c`);
    await Bun.write(source, code);
    await capture(
      [
        toolchain.cc,
        ...targetFlags(toolchain, arch, options.target ?? target),
        "-Werror=unguarded-availability-new",
        "-dynamiclib",
        "-Wl,-headerpad_max_install_names",
        "-o",
        library,
        source,
        ...(options.flags ?? []),
      ],
      { env: toolchain.env },
    );
    await relocate(library, root, async (argv) => {
      await capture(argv, { env: toolchain.env });
    });
    return library;
  }

  /** Checks a package a with a single library, which is compiled already. */
  async function inspectCompiled(
    changes: Partial<Parameters<typeof inspectLibraries>[0]> = {},
  ): Promise<LibraryReport> {
    const dependencies = changes.dependencies ?? {};
    return inspectLibraries({
      root,
      recipe: makeRecipe("a", {
        runtimeDependencies: Object.keys(dependencies),
      }),
      arch,
      deploymentTarget: target,
      toolchain,
      dependencies,
      temporaryDirectory: work,
      ...changes,
    });
  }

  /** Compiles and checks a package a with a single library. */
  async function inspect(
    code: string,
    {
      flags,
      target: otherTarget,
      ...changes
    }: Parameters<typeof compile>[2] & Parameters<typeof inspectCompiled>[0] = {},
  ): Promise<LibraryReport> {
    await compile("liba.1.dylib", code, {
      ...(flags ? { flags } : {}),
      ...(otherTarget ? { target: otherTarget } : {}),
    });
    return inspectCompiled(changes);
  }

  describe("availability of system functions", () => {
    // strchrnul is new in macOS 15.4.
    const ownPrototype = "char *strchrnul(const char *, int);\n";
    const caller = "char *a(const char *s) { return strchrnul(s, 1); }\n";

    test("accepts functions that the target has", async () => {
      const { problems } = await inspect(
        "#include <dirent.h>\nDIR *a(const char *s) { return opendir(s); }\n",
      );
      expect(problems).toEqual([]);
    });

    test("rejects a newer function that the code declares itself", async () => {
      const { problems } = await inspect(ownPrototype + caller);
      expect(problems).toEqual([
        expect.stringMatching(
          /_strchrnul from \/usr\/lib\/libSystem\.B\.dylib: .*macOS 15\.4 or newer/,
        ),
      ]);
    });

    test("rejects a weak import, even behind a check", async () => {
      const { problems } = await inspect(
        `#include <string.h>
        char *a(const char *s) {
          if (__builtin_available(macOS 15.4, *)) return strchrnul(s, 1);
          return 0;
        }`,
      );
      expect(problems).toContainEqual(expect.stringContaining("_strchrnul"));
    });

    test("rejects a function that no header declares", async () => {
      const { problems } = await inspect(
        "int __getlogin(char *, int);\nint a(char *s) { return __getlogin(s, 1); }\n",
      );
      expect(problems).toEqual([
        "liba.1.dylib: no header of the check declares ___getlogin from /usr/lib/libSystem.B.dylib",
      ]);
    });

    test("ignores the suffix that Intel symbols can have", async () => {
      const check = (symbol: string) =>
        checkAvailability(toolchain, arch, target, [{ symbol, library: "libSystem" }], [], work);
      expect(await check("_opendir$INODE64")).toEqual([]);
      expect(await check("_strchrnul$INODE64")).toHaveLength(1);
    });

    test("accepts names that the compiler adds only from libSystem", async () => {
      const check = (library: string) =>
        checkAvailability(toolchain, arch, target, [{ symbol: "___bzero", library }], [], work);
      expect(await check("/usr/lib/libSystem.B.dylib")).toEqual([]);
      expect(await check("/usr/lib/libiconv.2.dylib")).toEqual([
        "no header of the check declares ___bzero from /usr/lib/libiconv.2.dylib",
      ]);
    });

    test("accepts the class of constant strings only from CoreFoundation", async () => {
      const coreFoundation =
        "/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation";
      const constantString = "___CFConstantStringClassReference";
      const check = (symbol: string, library: string) =>
        checkAvailability(toolchain, arch, target, [{ symbol, library }], [], work);
      expect(await check(constantString, coreFoundation)).toEqual([]);
      for (const [symbol, library] of [
        [constantString, "/usr/lib/libSystem.B.dylib"],
        ["___bzero", coreFoundation],
      ] as const) {
        expect(await check(symbol, library)).toEqual([
          `no header of the check declares ${symbol} from ${library}`,
        ]);
      }
    });

    test("checks the classes of Objective-C", async () => {
      const check = (...symbols: string[]) =>
        checkAvailability(
          toolchain,
          arch,
          target,
          symbols.map((symbol) => ({ symbol, library: "Foundation" })),
          ["Foundation/Foundation.h"],
          work,
        );
      expect(await check("_OBJC_CLASS_$_NSString", "_OBJC_METACLASS_$_NSBundle")).toEqual([]);
      // The second one is new in macOS 14.
      expect(await check("_OBJC_CLASS_$_NoSuchClass", "_OBJC_CLASS_$_NSTermOfAddress")).toEqual([
        "no header of the check declares _OBJC_CLASS_$_NoSuchClass from Foundation",
        expect.stringMatching(/NSTermOfAddress.* from Foundation: .*macOS 14\.0 or newer/),
      ]);
    });

    test("compares C++ functions with a list, and reports all that are missing", async () => {
      const cxx = "/usr/lib/libc++.1.dylib";
      const known = "__Znwm";
      const check = (...imports: [symbol: string, library: string][]) =>
        checkAvailability(
          toolchain,
          arch,
          target,
          imports.map(([symbol, library]) => ({ symbol, library })),
          [],
          work,
        );
      expect(await check([known, cxx])).toEqual([]);
      expect(
        await check(
          [known, "/usr/lib/libSystem.B.dylib"],
          // libSystem has this one, but the list must not accept it from libc++.
          ["___bzero", cxx],
          [`${known}St11align_val_t`, cxx],
        ),
      ).toEqual([
        `the list in cxx.ts does not have ___bzero from ${cxx}`,
        `the list in cxx.ts does not have ${known}St11align_val_t from ${cxx}`,
        `no header of the check declares ${known} from /usr/lib/libSystem.B.dylib`,
      ]);
    });

    test("knows the headers of the system libraries that the recipe declares", async () => {
      const inspectIconv = (headers: string[]) =>
        inspect("#include <iconv.h>\nint a(iconv_t i) { return iconv_close(i); }\n", {
          flags: ["-liconv"],
          recipe: makeRecipe("a", {
            systemLibraries: [{ path: "/usr/lib/libiconv.2.dylib", headers }],
          }),
        });
      expect((await inspectIconv(["iconv.h"])).problems).toEqual([]);
      expect((await inspectIconv([])).problems).toEqual([
        "liba.1.dylib: no header of the check declares _iconv_close from /usr/lib/libiconv.2.dylib",
      ]);
    });

    test.each([
      ["chained fixups", "-Wl,-fixup_chains"],
      ["the older format", "-Wl,-no_fixup_chains"],
    ])("rejects a binding that strip removed from the symbol table, with %s", async (_, flag) => {
      const file = await compile(
        "liba.1.dylib",
        `${ownPrototype}char *(*pointer)(const char *, int) = strchrnul;
        char *a(const char *s) { return pointer(s, 1); }`,
        { flags: [flag, "-Wno-unguarded-availability-new"] },
      );
      const exports = join(work, "exports.txt");
      await Bun.write(exports, "_a\n");
      await capture(["strip", "-s", exports, file], { env: toolchain.env });
      await capture(["codesign", "--force", "--sign", "-", file], { env: toolchain.env });
      expect((await inspectCompiled()).problems).toEqual([
        "liba.1.dylib: binds _strchrnul, which its symbol table does not have",
      ]);
    });

    test("stops if dyld_info does not list the imports", async () => {
      await compile("liba.1.dylib", 'int puts(const char *);\nint a(void) { return puts(""); }\n');
      for (const [output, message] of [
        [
          "-fixups:\n segment section address type target",
          "imports symbols, but dyld_info lists none",
        ],
        ["-fixups:\n segment section address type target\n unknown", "cannot understand"],
        ["another format", "cannot understand"],
      ] as const) {
        await writeFiles(work, { "bin/dyld_info": `#!/bin/sh\ncat <<'E'\n${output}\nE\n` });
        await capture(["/bin/chmod", "+x", join(work, "bin/dyld_info")]);
        const env = { ...toolchain.env, PATH: `${work}/bin:${toolchain.env.PATH}` };
        await expect(inspectCompiled({ toolchain: { ...toolchain, env } })).rejects.toThrow(
          message,
        );
      }
    });

    test("rejects a symbol that any library could provide", async () => {
      const { problems } = await inspect(
        "int missing(void);\nint a(void) { return missing(); }\n",
        { flags: ["-Wl,-undefined,dynamic_lookup"] },
      );
      expect(problems).toEqual([
        "liba.1.dylib: _missing belongs to no library, but to dynamic lookup",
      ]);
    });
  });

  describe("libraries", () => {
    const code = "int a_open(void) { return 1; }\n";

    test("records what a library uses from a dependency", async () => {
      await compile("libz.1.dylib", "int z_open(void) { return 1; }\n");
      const z = {
        file: "libz.1.dylib",
        installName: "@rpath/libz.1.dylib",
        currentVersion: "0.0.0",
        compatibilityVersion: "0.0.0",
        symbols: ["_z_open"],
      };
      const { problems, libraries, runtime } = await inspect(
        "int z_open(void);\nint a_open(void) { return z_open(); }\n",
        {
          flags: [join(root, "lib/libz.1.dylib")],
          dependencies: { z: [z] },
        },
      );
      expect(problems).toEqual([]);
      expect(libraries).toMatchObject([
        { installName: "@rpath/liba.1.dylib", symbols: ["_a_open"] },
      ]);
      expect(runtime).toEqual({
        z: [
          {
            installName: "@rpath/libz.1.dylib",
            compatibilityVersion: "0.0.0",
            symbols: ["_z_open"],
          },
        ],
      });
    });

    test("rejects the zlib of the system, and a dependency without use", async () => {
      const { problems } = await inspect(
        "#include <zlib.h>\nconst char *a(void) { return zlibVersion(); }\n",
        { flags: ["-lz"], dependencies: { z: [] } },
      );
      expect(problems).toEqual([
        "liba.1.dylib: loads /usr/lib/libz.1.dylib, which the recipe does not declare",
        "no library loads the declared dependency z",
      ]);
    });

    test.each(["13.0", "12.0.1"])("rejects the deployment target %s", async (other) => {
      const { problems } = await inspect(code, { target: other });
      expect(problems).toEqual([`liba.1.dylib: needs macOS ${other}, not 12.0`]);
    });

    test("rejects a change after the signature", async () => {
      const file = await compile("liba.1.dylib", code);
      await capture(["install_name_tool", "-add_rpath", "/other", file], {
        env: toolchain.env,
      });
      const { problems } = await inspectCompiled();
      expect(problems).toEqual([
        "liba.1.dylib: has the rpaths [@loader_path, /other]",
        expect.stringContaining("liba.1.dylib: bad signature"),
      ]);
    });
  });

  describe("support archives", () => {
    const file = "lib/a/liba.a";

    /** Makes an archive of objects, or of text for a member without options. */
    async function pack(
      members: Readonly<Record<string, { arch?: string; target?: string } | undefined>>,
    ): Promise<void> {
      await writeFiles(work, { "a.c": "int a(void) { return 1; }\n" });
      for (const [member, options] of Object.entries(members)) {
        const flags = targetFlags(toolchain, options?.arch ?? arch, options?.target ?? target);
        await (options
          ? capture([toolchain.cc, ...flags, "-c", "-o", member, "a.c"], {
              cwd: work,
              env: toolchain.env,
            })
          : Bun.write(join(work, member), "not an object\n"));
      }
      await mkdir(join(root, "lib/a"));
      // Without a table of symbols, because ranlib removes members that are no objects.
      await capture(["ar", "-rcS", join(root, file), ...Object.keys(members)], {
        cwd: work,
        env: toolchain.env,
      });
    }

    const check = () => inspectArchive(root, file, arch, target, toolchain);

    test("accepts objects for the deployment target, and for an older system", async () => {
      await pack({ "same.o": {}, "older.o": { target: "11.0" } });
      await capture(["ranlib", join(root, file)], { env: toolchain.env });
      expect(await check()).toEqual([]);
    });

    test("reports each member that the linker could not use", async () => {
      const other = arch === "arm64" ? "x86_64" : "arm64";
      await pack({
        "newer.o": { target: "12.0.1" },
        "note.txt": undefined,
        "other.o": { arch: other },
        "right.o": {},
      });
      expect(await check()).toEqual([
        `${file}(newer.o) needs macOS 12.0.1, not 12.0`,
        `${file}(note.txt) is not an object`,
        `${file}(other.o) is for ${other}, not ${arch}`,
      ]);
    });

    test("reports an object with a name like the table of symbols", async () => {
      // otool prints nothing about such a member.
      await pack({ "a.o": {}, "__.SYMDEF_extra.o": {} });
      expect(await check()).toEqual([`${file}(__.SYMDEF_extra.o) is not an object`]);
    });

    test("rejects an archive without objects", async () => {
      await writeFiles(root, { [file]: "!<arch>\n" });
      expect(await check()).toEqual([`${file} has no objects`]);
    });

    test("does not accept output of otool that it does not understand", async () => {
      await pack({ "a.o": {} });
      const inspectWith = async (output: string) => {
        await writeFiles(work, { "bin/otool": `#!/bin/sh\ncat <<'E'\n${output}\nE\n` });
        await capture(["/bin/chmod", "+x", join(work, "bin/otool")]);
        const env = { ...toolchain.env, PATH: `${work}/bin:${toolchain.env.PATH}` };
        return inspectArchive(root, file, arch, target, { env });
      };
      expect(await inspectWith("another format")).toEqual([`${file}(a.o) is not an object`]);
      expect(await inspectWith(`${file}(a.o):\nMach header`)).toEqual([
        `${file}(a.o) is not a 64-bit object`,
      ]);
      const cpu = arch === "arm64" ? 16777228 : 16777223;
      const header = `Mach header
      magic  cputype cpusubtype  caps    filetype ncmds sizeofcmds      flags
 0xfeedfacf ${cpu}          0  0x00           1     4        360 0x00002000`;
      expect(await inspectWith(`${file}(a.o):\n${header}`)).toEqual([
        `${file}(a.o) does not say which macOS it is for`,
      ]);
      await expect(inspectWith(`${file}(b.o):\n${header}`)).rejects.toThrow("cannot understand");
    });
  });

  describe("files", () => {
    let prefix: string;
    let source: string;
    beforeEach(async () => {
      prefix = join(work, "prefix");
      source = join(work, "source");
      root = join(work, "collected");
      await writeFiles(prefix, { "lib/liba.1.dylib": "library", "include/a.h": "" });
      await writeFiles(source, { LICENSE: "own", "third_party/LICENSE": "other" });
    });

    test("ships the files that links inside of the build lead to", async () => {
      await writeFiles(prefix, { "lib/liba.1.2.dylib": "library 1.2" });
      await rm(join(prefix, "lib/liba.1.dylib"));
      await symlink("liba.1.2.dylib", join(prefix, "lib/liba.1.dylib"));
      await symlink("LICENSE", join(source, "COPYING"));
      await collectFiles(makeRecipe("a", { licenses: ["COPYING"] }), source, prefix, root);
      expect(await Bun.file(join(root, "lib/liba.1.dylib")).text()).toBe("library 1.2");
      expect(await Bun.file(join(root, "share/licenses/a/COPYING")).text()).toBe("own");
    });

    test("does not follow a link of a library or a license out of the build", async () => {
      // The name of this directory only begins like the one of the build.
      const outside = `${prefix}-other/file`;
      await Bun.write(outside, "foreign");
      const collect = () => collectFiles(makeRecipe("a"), source, prefix, root);

      await rm(join(prefix, "lib/liba.1.dylib"));
      await symlink(outside, join(prefix, "lib/liba.1.dylib"));
      await expect(collect()).rejects.toThrow(`leads to ${outside}, outside of ${prefix}`);

      await rm(join(prefix, "lib/liba.1.dylib"));
      await Bun.write(join(prefix, "lib/liba.1.dylib"), "library");
      await rm(join(source, "LICENSE"));
      await symlink(outside, join(source, "LICENSE"));
      await expect(collect()).rejects.toThrow(`leads to ${outside}, outside of ${source}`);
    });

    test("ships two licenses with the same name", async () => {
      const recipe = makeRecipe("a", { licenses: ["LICENSE", "third_party/LICENSE"] });
      await collectFiles(recipe, source, prefix, root);
      const licenses = join(root, "share/licenses/a");
      expect(await Bun.file(join(licenses, "LICENSE")).text()).toBe("own");
      expect(await Bun.file(join(licenses, "third_party/LICENSE")).text()).toBe("other");
      expect(await checkFiles(recipe, root, [work])).toEqual([]);
    });

    test("makes every path of the prefix in a .pc file relative", async () => {
      const recipe = makeRecipe("a", { pkgConfig: ["a.pc"] });
      const install = (text: string) => writeFiles(root, { "lib/pkgconfig/a.pc": text });
      await install(`# Made by a script

prefix=${prefix}
exec_prefix=${prefix}
libdir=${prefix}/lib
sysconfdir=${prefix}-other/etc
Libs: -L${prefix}/lib -la
`);
      await relocatePkgConfig(recipe, root, prefix);
      expect(await Bun.file(join(root, "lib/pkgconfig/a.pc")).text()).toBe(`# Made by a script

prefix=\${pcfiledir}/../..
exec_prefix=\${prefix}
libdir=\${prefix}/lib
sysconfdir=${prefix}-other/etc
Libs: -L\${prefix}/lib -la
`);
      await install(`libdir=${prefix}/lib\nprefix=${prefix}\n`);
      await expect(relocatePkgConfig(recipe, root, prefix)).rejects.toThrow("does not begin with");
    });

    test("rejects absolute paths in .pc files, but not the slashes of other text", async () => {
      const recipe = makeRecipe("a", { pkgConfig: ["a.pc"] });
      await writeFiles(prefix, {
        "lib/pkgconfig/a.pc": `prefix=\${pcfiledir}/../..
includedir=\${prefix}/include
sysconfdir=/etc
Description: input/output and TCP/IP
URL: https://example.org/a
Libs: -L\${prefix}/lib -L/opt/x/lib -Wl,-rpath,/opt/y/lib -la
Cflags: -I\${includedir} -isystem /usr/include
`,
      });
      await collectFiles(recipe, source, prefix, root);
      expect(await checkFiles(recipe, root, [work])).toEqual(
        ["/etc", "/opt/x/lib", "/opt/y/lib", "/usr/include"].map(
          (path) => `lib/pkgconfig/a.pc contains the absolute path ${path}`,
        ),
      );
    });
  });

  test("rejects leaked paths, foreign links, and undeclared files", async () => {
    await compile("liba.1.dylib", `const char *a(void) { return "${work}/prefix/share"; }\n`);
    await writeFiles(root, {
      "include/a.h": "// /opt/homebrew/include\n",
      "include/a/sdk.h": "// /Xcode/SDK/usr/include\n",
      "include/extra.h": "",
      "lib/a/libextra.a": "",
      "lib/a/libleak.a": `${work}/source`,
      "share/licenses/a/LICENSE": "",
    });
    await symlink("/usr/lib/libz.dylib", join(root, "lib/liba.dylib"));
    const recipe = makeRecipe("a", {
      libraries: [{ file: "liba.1.dylib", links: ["liba.dylib"] }],
      headers: ["a", "a.h"],
      pkgConfig: ["a.pc"],
      supportArchives: ["a/libleak.a", "a/libmissing.a"],
    });
    expect(await checkFiles(recipe, root, [work, "/Xcode/SDK"])).toEqual([
      "include/a.h contains /opt/homebrew",
      "include/a/sdk.h contains /Xcode/SDK",
      "include/extra.h is not declared",
      "lib/a/libextra.a is not declared",
      `lib/a/libleak.a contains ${work}`,
      "lib/a/libmissing.a is missing",
      `lib/liba.1.dylib contains ${work}`,
      "lib/liba.dylib links to /usr/lib/libz.dylib, outside of the package",
      "lib/pkgconfig/a.pc is missing",
    ]);
  });

  describe("downloaded tools", () => {
    test("are part of the environment, but only on their platform", async () => {
      const recipe = makeRecipe("a", {
        hostTools: ["make"],
        downloadedTools: { "macos-x86_64": ["nasm"] },
      });
      const intel = await describeToolchain(toolchain, recipe, "macos-x86_64");
      const { hostTools, ...rest } = await describeToolchain(toolchain, recipe, "macos-arm64");
      expect(Object.keys(hostTools)).toEqual(["make"]);
      expect(intel).toEqual({
        ...rest,
        hostTools: {
          ...hostTools,
          nasm: expect.stringMatching(/^[\d.]+ from https:.* [0-9a-f]{64}$/),
        },
      });
    });

    test("must have their programs", async () => {
      await writeFiles(work, { "a-1/bin/a": "#!/bin/sh\n" });
      await capture(["/bin/chmod", "+x", join(work, "a-1/bin/a")]);
      const file = join(work, "a.zip");
      await capture(["/usr/bin/tar", "-a", "-cf", file, "-C", work, "a-1"]);
      const unpack = (directory: string, programs: string[]) => {
        const tool = { version: "1", url: "", sha256: "", file, directory, programs };
        return unpackTools([tool], join(work, programs.join()), async (argv) => {
          await capture(argv);
        });
      };
      const [path] = await unpack("a-1/bin", ["a"]);
      expect(await Bun.file(join(path!, "a")).exists()).toBe(true);
      await expect(unpack("a-1/bin", ["a", "b"])).rejects.toThrow("a.zip has no program a-1/bin/b");
    });

    test("can come from a script", async () => {
      await writeFiles(work, { "a-1/a.in": "#!/bin/sh\n" });
      const file = join(work, "a.zip");
      await capture(["/usr/bin/tar", "-a", "-cf", file, "-C", work, "a-1"]);
      const tool = { version: "1", url: "", sha256: "", file, directory: "bin", programs: ["a"] };
      const unpack = (prepare: string) =>
        unpackTools([{ ...tool, prepare }], join(work, prepare.split(" ")[0]!), (argv, cwd) =>
          run(argv, cwd ? { cwd } : {}),
        );
      const [path] = await unpack("mkdir bin; cp a-1/a.in bin/a; chmod +x bin/a");
      expect(await Bun.file(join(path!, "a")).text()).toBe("#!/bin/sh\n");
      await expect(unpack("false; true")).rejects.toThrow();
    });
  });

  describe("sandbox", () => {
    /** Runs a shell command as a build would, and returns its exit status. */
    async function runSandboxed(script: string, directory = work): Promise<number> {
      const isolation = await sandbox(directory, toolchain.developerDirectory);
      const { code } = await attempt([...isolation, "/bin/sh", "-c", script], {
        cwd: directory,
        env: { ...toolchain.env, TMPDIR: directory },
      });
      return code;
    }

    test("denies the network", async () => {
      const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
      const fetch = `/usr/bin/curl -sf http://127.0.0.1:${server.port}/`;
      expect((await attempt(["/bin/sh", "-c", fetch])).code).toBe(0);
      expect(await runSandboxed(fetch)).not.toBe(0);
      await server.stop();
    });

    test("allows only sockets of this Mac and below the work directory, if a package asks", async () => {
      const outside = join(await realpath(await temporaryDirectory()), "socket");
      const server = Bun.listen({ unix: outside, socket: { data() {} } });
      // The last address is reserved for documentation, so it needs no network. EPERM is
      // the answer of the sandbox, and not that of a network or a server that is not there.
      const script = `
import errno, json, socket, sys
results = {}
def attempt(name, action):
    try:
        action()
        results[name] = "ok"
    except OSError as error:
        results[name] = errno.errorcode.get(error.errno, str(error))
def exchange(family, address):
    with socket.socket(family) as server, socket.socket(family) as client:
        server.bind(address)
        server.listen()
        client.connect(server.getsockname())
def connect(family, address):
    with socket.socket(family) as client:
        client.settimeout(5)
        client.connect(address)
def send(address):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as client:
        client.sendto(b"x", address)
attempt("loopback", lambda: exchange(socket.AF_INET, ("127.0.0.1", 0)))
attempt("inside", lambda: exchange(socket.AF_UNIX, "socket"))
attempt("outside", lambda: connect(socket.AF_UNIX, sys.argv[1]))
attempt("other computer, TCP", lambda: connect(socket.AF_INET, ("192.0.2.1", 443)))
attempt("other computer, UDP", lambda: send(("192.0.2.1", 53)))
print(json.dumps(results))
`;
      const probe = async (options?: { localSockets: boolean }): Promise<unknown> => {
        const isolation = await sandbox(work, toolchain.developerDirectory, options);
        const env = { ...toolchain.env, HOME: work };
        await rm(join(work, "socket"), { force: true });
        return JSON.parse(
          await capture([...isolation, "python3", "-c", script, outside], { cwd: work, env }),
        );
      };
      const denied = {
        outside: "EPERM",
        "other computer, TCP": "EPERM",
        "other computer, UDP": "EPERM",
      };
      try {
        expect(await probe({ localSockets: true })).toEqual({
          loopback: "ok",
          inside: "ok",
          ...denied,
        });
        expect(await probe()).toEqual({ loopback: "EPERM", inside: "EPERM", ...denied });
      } finally {
        server.stop();
      }
    });

    test("gives a directory a short path, and removes that after a failure", async () => {
      const directory = join(work, "a".repeat(100));
      await mkdir(directory);
      const isolation = await sandbox(work, toolchain.developerDirectory);
      let link = "";
      const use = withShortPath(directory, async (path) => {
        link = path;
        // Leaves 60 of the 104 bytes to the tests of a package.
        expect(link.length).toBeLessThan(44);
        await capture([...isolation, "/usr/bin/touch", join(link, "file")]);
        expect(await Bun.file(join(directory, "file")).exists()).toBe(true);
        throw new Error("the build failed");
      });
      await expect(use).rejects.toThrow("the build failed");
      await expect(readlink(link)).rejects.toThrow("ENOENT");
      // Only the link is gone.
      expect(await Bun.file(join(directory, "file")).exists()).toBe(true);
    });

    test("denies files of the user, and writes outside of the work directory", async () => {
      const outside = await mkdtemp(join(homedir(), ".emacs-build-deps-test-"));
      try {
        await writeFiles(outside, {
          secret: "",
          "work/file": "",
          program: "#!/bin/sh\n",
        });
        await capture(["/bin/chmod", "+x", join(outside, "program")]);
        const inside = join(outside, "work");
        expect(await runSandboxed(`cat ${outside}/secret`)).not.toBe(0);
        expect(await runSandboxed(`${outside}/program`)).not.toBe(0);
        // A work directory inside the home directory still works.
        expect(await runSandboxed("cat file >copy && mkdir -p $PWD/a/b && cd a/b", inside)).toBe(0);
        expect(await runSandboxed(`touch ${outside}/new`, inside)).not.toBe(0);
        expect(await runSandboxed(`cat ${outside}/secret`, inside)).not.toBe(0);
      } finally {
        await rm(outside, { recursive: true });
      }
      expect(await runSandboxed("echo >/dev/null")).toBe(0);
    });

    test("denies Homebrew and other packages", async () => {
      // No machine has all of these, so this reads the rules instead.
      const profile = (await sandbox(work, "/Xcode")).at(-1);
      for (const path of [
        "/opt/homebrew",
        "/usr/local",
        "/opt/local",
        "/nix",
        "/Library/Frameworks",
      ]) {
        expect(profile).toContain(`(subpath "${path}")`);
      }
      // Every Mac has this directory.
      expect(await runSandboxed("ls /usr/local")).not.toBe(0);
    });

    test("still runs the compiler", async () => {
      await Bun.write(join(work, "a.c"), "int main(void) { return 0; }\n");
      expect(await runSandboxed(`${toolchain.cc} -o a a.c && ./a`)).toBe(0);
    });
  });
});
