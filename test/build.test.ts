import { expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { writeBuildSet } from "../src/assemble.ts";
import { createBuilder, hostPlatform } from "../src/build/build.ts";
import { capture } from "../src/build/run.ts";
import { listFiles, sha256File } from "../src/files.ts";
import { resolve } from "../src/resolve.ts";
import { FakeGitHub, makeRecipe, temporaryDirectory, writeFiles } from "./helpers.ts";

const configure = `#!/bin/sh
echo "PREFIX = \${1#--prefix=}" >config.mk
`;

const makefile = `include config.mk
all: libtiny.1.dylib libhelp.a
libhelp.a: tiny.c
\t$(CC) $(CFLAGS) -c -o help.o tiny.c
\tar -rc $@ help.o
libtiny.1.dylib: tiny.c
\t$(CC) $(CFLAGS) $(LDFLAGS) -dynamiclib -install_name $(PREFIX)/lib/$@ -o $@ tiny.c
check: libtiny.1.dylib
\ttest -f libtiny.1.dylib
install: libtiny.1.dylib libhelp.a
\tmkdir -p $(PREFIX)/lib $(PREFIX)/include
\tcp libtiny.1.dylib $(PREFIX)/lib
\ttouch $(PREFIX)/lib/libtiny.la
\tmkdir $(PREFIX)/lib/tiny
\tcp libhelp.a $(PREFIX)/lib/tiny
\tcp tiny.h $(PREFIX)/include
\tmkdir $(PREFIX)/include/tiny-1
\tcp tiny.h $(PREFIX)/include/tiny-1
\tln -s tiny-1 $(PREFIX)/include/tiny
.PHONY: all check install
`;

const patch = `Gives the function another name.
--- a/tiny.c
+++ b/tiny.c
@@ -1 +1 @@
-int tiny_original(void) { return 1; }
+int tiny_patched(void) { return 1; }
`;

test.skipIf(process.platform !== "darwin")(
  "builds a package with a patch from source to release files",
  async () => {
    const root = await temporaryDirectory();
    const platform = hostPlatform();
    const deploymentTarget = "12.0.1";
    const directory = "tiny-1.0";
    await writeFiles(join(root, directory), {
      configure,
      Makefile: makefile,
      "tiny.c": "int tiny_original(void) { return 1; }\n",
      "tiny.h": "int tiny_patched(void);\n",
      LICENSE: "own",
      "third_party/LICENSE": "other",
    });
    await capture(["/bin/chmod", "+x", join(root, directory, "configure")]);
    const archive = join(root, "tiny-1.0.tar.gz");
    await capture(["/usr/bin/tar", "-czf", archive, "-C", root, directory]);
    const sha256 = await sha256File(archive);
    // The build finds the source here, so it downloads nothing.
    await Bun.write(join(root, "sources", sha256, "tiny-1.0.tar.gz"), Bun.file(archive));

    await writeFiles(root, {
      "recipes/tiny/recipe.ts": "",
      "recipes/tiny/rename.patch": patch,
      "src/build/build.ts": "",
    });
    const recipe = makeRecipe("tiny", {
      source: { url: "https://example.invalid/tiny-1.0.tar.gz", sha256, directory },
      patches: ["rename.patch"],
      licenses: ["LICENSE", "third_party/LICENSE"],
      headers: ["tiny.h", "tiny-1", "tiny"],
      supportArchives: ["tiny/libhelp.a"],
      hostTools: ["make"],
      build: ({ configureMake }) => configureMake({ configure: [], check: "check" }),
    });
    const logs: string[] = [];
    const run = async () =>
      resolve({
        registry: { tiny: recipe },
        names: ["tiny"],
        platform,
        deploymentTarget,
        root,
        cache: join(root, ".build"),
        github: new FakeGitHub(),
        builder: await createBuilder({
          sources: join(root, "sources"),
          commit: "a".repeat(40),
          jobs: 1,
        }),
        builds: 1,
        report: () => {},
        printLog: (_, text) => logs.push(text),
        warn: console.warn,
      });

    const packages = await run();
    expect(packages).toMatchObject([
      {
        state: "built",
        manifest: {
          patches: [
            {
              file: "rename.patch",
              sha256: await sha256File(join(root, "recipes/tiny/rename.patch")),
            },
          ],
          licenses: ["share/licenses/tiny/LICENSE", "share/licenses/tiny/third_party/LICENSE"],
          platforms: {
            [platform]: {
              libraries: [{ symbols: ["_tiny_patched"] }],
              supportArchives: ["lib/tiny/libhelp.a"],
            },
          },
        },
      },
    ]);
    expect(await run()).toMatchObject([{ state: "reused" }]);
    // The output of a command is between its line and the next one.
    expect(logs).toEqual([
      expect.stringMatching(
        /^building tiny-1\.0-r1 [^]*\] \$ make -j1 check\ntest -f libtiny\.1\.dylib\n\[[^]*\nnot shipped: lib\/libtiny\.la\n/,
      ),
    ]);

    const output = join(root, "out");
    await writeBuildSet(packages, root, output, platform, deploymentTarget);
    const release = join(output, "tiny-1.0-r1");
    const files = [
      "manifest.json",
      "rename.patch",
      `tiny-1.0-r1-${platform}.tar.xz`,
      "tiny-1.0.tar.gz",
    ];
    expect(await listFiles(release)).toEqual(["SHA256SUMS", ...files]);
    const sums = await Bun.file(join(release, "SHA256SUMS")).text();
    expect(Array.from(sums.matchAll(/ {2}(.+)$/gm), ([, file]) => file)).toEqual(files);
    const packedFile = join(release, `tiny-1.0-r1-${platform}.tar.xz`);
    const packed = await capture(["/usr/bin/tar", "-tf", packedFile]);
    expect(packed.split("\n")).toEqual([
      "include/tiny",
      "include/tiny-1/tiny.h",
      "include/tiny.h",
      "lib/libtiny.1.dylib",
      "lib/tiny/libhelp.a",
      "share/licenses/tiny/LICENSE",
      "share/licenses/tiny/third_party/LICENSE",
    ]);
    const unpacked = join(root, "unpacked");
    await mkdir(unpacked);
    await capture(["/usr/bin/tar", "-xf", packedFile, "-C", unpacked]);
    expect(await Bun.file(join(unpacked, "include/tiny/tiny.h")).exists()).toBe(true);
  },
  60_000,
);
