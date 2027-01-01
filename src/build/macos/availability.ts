import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { attempt } from "../run.ts";
import { cxxLibrary, cxxSymbols } from "./cxx.ts";
import { targetFlags, type Toolchain } from "./toolchain.ts";

export const systemLibrary = "/usr/lib/libSystem.B.dylib";

export interface SystemImport {
  /** The name in the symbol table, such as _opendir$INODE64. */
  symbol: string;
  library: string;
}

// Together these declare what C libraries usually import from the system.
const commonHeaders = [
  "CommonCrypto/CommonRandom.h",
  "aio.h",
  "arpa/inet.h",
  "assert.h",
  "copyfile.h",
  "crt_externs.h",
  "ctype.h",
  "dirent.h",
  "dispatch/dispatch.h",
  "dlfcn.h",
  "err.h",
  "errno.h",
  "execinfo.h",
  "fcntl.h",
  "fenv.h",
  "fnmatch.h",
  "fstab.h",
  "ftw.h",
  "getopt.h",
  "glob.h",
  "grp.h",
  "ifaddrs.h",
  "inttypes.h",
  "langinfo.h",
  "launch.h",
  "libgen.h",
  "libkern/OSAtomic.h",
  "libkern/OSCacheControl.h",
  "libproc.h",
  "locale.h",
  "mach-o/dyld.h",
  "mach/mach.h",
  "mach/mach_time.h",
  "malloc/malloc.h",
  "math.h",
  "net/if.h",
  "netdb.h",
  "netinet/in.h",
  "netinet/tcp.h",
  "os/lock.h",
  "poll.h",
  "pthread.h",
  "pwd.h",
  "regex.h",
  "sched.h",
  "search.h",
  "semaphore.h",
  "setjmp.h",
  "signal.h",
  "spawn.h",
  "stdio.h",
  "stdlib.h",
  "string.h",
  "strings.h",
  "sys/attr.h",
  "sys/clonefile.h",
  "sys/event.h",
  "sys/file.h",
  "sys/ioctl.h",
  "sys/mman.h",
  "sys/mount.h",
  "sys/param.h",
  "sys/random.h",
  "sys/resource.h",
  "sys/select.h",
  "sys/socket.h",
  "sys/stat.h",
  "sys/statvfs.h",
  "sys/sysctl.h",
  "sys/time.h",
  "sys/times.h",
  "sys/uio.h",
  "sys/un.h",
  "sys/utsname.h",
  "sys/wait.h",
  "sys/xattr.h",
  "syslog.h",
  "termios.h",
  "time.h",
  "unistd.h",
  "unwind.h",
  "utime.h",
  "uuid/uuid.h",
  "wchar.h",
  "wctype.h",
  "xlocale.h",
];

// The compiler and the linker add these symbols by themselves, so no header declares
// them. The SDK of macOS 11.3 lists all of them, for arm64 and x86_64.
const systemSymbols = new Set([
  "____chkstk_darwin",
  "___bzero",
  "___chkstk_darwin",
  "___cxa_atexit",
  "___memcpy_chk",
  "___memmove_chk",
  "___memset_chk",
  "___snprintf_chk",
  "___sprintf_chk",
  "___stack_chk_fail",
  "___stack_chk_guard",
  "___strcat_chk",
  "___strcpy_chk",
  "___strlcat_chk",
  "___strlcpy_chk",
  "___strncat_chk",
  "___strncpy_chk",
  "___udivti3",
  "___vsnprintf_chk",
  // The standard library of Rust names these two. They are only for a kind of address that macOS
  // does not use, so nothing calls them, and the header marks them as unavailable.
  "__Unwind_GetDataRelBase",
  "__Unwind_GetTextRelBase",
  "__tlv_bootstrap",
  "dyld_stub_binder",
]);
const toolchainSymbols = new Map([
  [systemLibrary, systemSymbols],
  [
    "/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation",
    // Every constant string of the macro CFSTR refers to it.
    new Set(["___CFConstantStringClassReference"]),
  ],
  [
    "/usr/lib/libobjc.A.dylib",
    new Set([
      "__objc_empty_cache",
      "_objc_alloc",
      "_objc_alloc_init",
      "_objc_autorelease",
      "_objc_autoreleasePoolPop",
      "_objc_autoreleasePoolPush",
      "_objc_opt_class",
      "_objc_opt_isKindOfClass",
      "_objc_opt_new",
      "_objc_release",
      "_objc_retain",
    ]),
  ],
]);

/**
 * Finds imports that the oldest supported system may not have.
 *
 * The compiler warns about such functions only where the SDK declares them, so
 * code with its own declaration, or a check of a configure script, gets past it.
 * This asks the compiler again about each symbol that the library really imports.
 */
export async function checkAvailability(
  toolchain: Toolchain,
  arch: string,
  deploymentTarget: string,
  imports: readonly SystemImport[],
  /** Headers of the system libraries that the recipe declares. */
  libraryHeaders: readonly string[],
  temporaryDirectory: string,
): Promise<string[]> {
  const headers = [...commonHeaders, ...libraryHeaders];
  // C cannot name the symbols of C++, so those are in a list.
  const problems = imports
    .filter(({ symbol, library }) => library === cxxLibrary && !cxxSymbols.has(symbol))
    .map(({ symbol, library }) => `the list in cxx.ts does not have ${symbol} from ${library}`);
  const checked = imports.filter(
    ({ symbol, library }) => library !== cxxLibrary && !toolchainSymbols.get(library)?.has(symbol),
  );
  const lines = [
    ...headers.map((header) => `#include <${header}>`),
    ...checked.map(({ symbol }, i) => {
      const objcClass = /^_OBJC_(?:META)?CLASS_\$_(.+)$/.exec(symbol)?.[1];
      const name = symbol.replace(/^_/, "").replace(/\$.*$/, "");
      const value = objcClass ? `[${objcClass} class]` : `&(${name})`;
      return `void *import${i}(void) { return (void *)${value}; }`;
    }),
  ];
  const directory = await mkdtemp(join(temporaryDirectory, "availability-"));
  const file = join(directory, "imports.m");
  await Bun.write(file, `${lines.join("\n")}\n`);
  const { code, stderr } = await attempt(
    [
      toolchain.cc,
      ...targetFlags(toolchain, arch, deploymentTarget),
      "-fsyntax-only",
      // Without this, string.h does not declare memset_s.
      "-D__STDC_WANT_LIB_EXT1__=1",
      "-ferror-limit=0",
      "-Wno-everything",
      "-Werror=unguarded-availability",
      "-Werror=unguarded-availability-new",
      file,
    ],
    { env: toolchain.env },
  );
  await rm(directory, { recursive: true });
  if (code === 0) return problems;

  let understood = false;
  for (const line of stderr.split("\n")) {
    const [, number, message] = /imports\.m:(\d+):\d+: (?:fatal )?error: (.*)$/.exec(line) ?? [];
    if (!number || !message) continue;
    const found = checked[Number(number) - 1 - headers.length];
    if (!found) throw new Error(`the check of system symbols failed: ${line}`);
    understood = true;
    const { symbol, library } = found;
    problems.push(
      /undeclared/.test(message)
        ? `no header of the check declares ${symbol} from ${library}`
        : `${symbol} from ${library}: ${message}`,
    );
  }
  if (!understood) {
    throw new Error(`the check of system symbols failed:\n${stderr}`);
  }
  return problems;
}
