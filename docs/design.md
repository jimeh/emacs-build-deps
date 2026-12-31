# Design

A self-contained Emacs carries its libraries inside the application. For that, they must
work in any directory, and on older systems than the one that built them. They must also
not load anything by accident that only the build machine has. Packages of Homebrew and
Nix do not promise all of this, so this repository builds the libraries itself.

The main ideas:

- Every package version is a separate release that never changes. An update of one
  library does not build or publish the others again.
- The recipes on `main` are a tested set. A new version of one package is tested together
  with the published archives of the others.
- A release has everything that someone needs to use it, to check it, and to see what
  is in it. It does not need this repository.

## Recipes

A recipe is a TypeScript object in `recipes/<name>/recipe.ts`. It declares facts, such as
the source with its checksum, the dependencies, and the files to ship. Its function
`build` has the steps. TypeScript checks the names of packages, and
[`src/recipe.ts`](../src/recipe.ts) describes all fields.

Make a new field optional, and set it only where a package needs it. A field in every recipe
would change the data digest of every published package, which the next section explains.

There are four kinds of things that a build can use, because they have different
consequences:

| Field                 | Meaning                                                           | After an update of it                                 |
| --------------------- | ----------------------------------------------------------------- | ----------------------------------------------------- |
| `hostTools`           | Programs of the system, such as `make`                            | Nothing. The manifest records the version             |
| `downloadedTools`     | Programs that macOS and Xcode do not have, such as CMake          | Nothing. The manifest records the version and digest  |
| `buildDependencies`   | Packages that become part of the result, such as static libraries | Every dependent needs a new revision                  |
| `runtimeDependencies` | Packages whose libraries the result loads                         | Dependents stay, as long as the library is compatible |

[`tools.ts`](../src/build/macos/tools.ts) has the exact version, address, and checksum of each
program that a build can download. A recipe chooses them for each platform. Nothing of them is
shipped. A change in that file builds all packages again that are not published, like any
change of the code of the build. Published packages stay.

Packages ship shared libraries, headers, `.pc` files, and licenses. They do not ship
static libraries, `.la` files, `*-config` scripts, programs, or manual pages. Most of
these contain fixed paths, and Emacs does not need them. The build prints what it leaves
out.

Static libraries that a package itself reads at run time are the exception. The recipe
lists them in `supportArchives`, and the manifest has their paths. They must come from the
source of the package, like its headers. A static library of another package would make
that package a build dependency.

### Several versions of one package

A program can need an older version of a library, while others need a newer one that is not
compatible. Then the recipe file exports a list with one recipe for each version. Today only
Tree-sitter has two. Emacs 29 and 30 use a function that 0.26 removed, so they need 0.25. Emacs 31
and later also accept 0.25, but 0.27 is the newer one, and the one to keep up to date for them.

- Every version has its own revision, release, and entry in the store. An update of one of them
  does not build or publish the other one again if that is published. Before that, both are built
  again, because the build key covers the whole directory of the recipe.
- `mise run build <name>` builds all versions of the package.
- No package can depend on a package with several versions, because the recipe could not say
  which one it needs. The first package that has to do this must decide how to choose.
- The versions have files with the same names, so each one needs its own prefix.

The text digest, which the next section explains, covers the whole directory of the recipe. So
after an update of one version, every build warns that the recipe of the other, published version
changed. The warning stays until that version has a new release too. During that time, a real
change of its build steps gives the same warning, so look at the difference before you ignore it.

## Which packages are built

A package has three identities.

1. **The release tag**, such as `libpng-1.6.59-r1`. If a release with this tag is
   published, it is used, and never built again. Only the status 404 means that there is
   no release. After a temporary error the build asks again a few times. After any other
   failure it stops, because a guess could build something that is already public.
2. **The digests of the recipe.** The manifest has two of them:
   - The data digest covers all that the recipe declares, and the content of its patches.
     If it differs from the published one, the build stops and asks for a higher
     `revision`.
   - The text digest covers all files of the recipe. If only this one differs, the build
     prints a warning. The change can be a comment, or a change of `build` that does
     matter. Only a person can tell, and a change of format must not lead to new releases
     of every package.
3. **The build key**, for packages that are not published. It covers both digests of the
   recipe, the platform, the deployment target, the versions of Xcode, the SDK, and the
   tools, the code of the build, and the tag and the archive digest of each package
   that the build uses. The code of the build is `src/build/build.ts` with every file of
   this repository that it imports while it runs. `.build/store` has a directory for each
   key. If a complete build with that key is there, it is reused.

So a new compiler leads to new builds of what is not published yet, and never touches a
published package.

When two builds with the same key run at the same time, the first one that finishes
stays in the store, and the other one uses it. Two builds of the same source are not
identical byte for byte, and dependents record the digest of the archive that they used.

CI keeps the store of each platform in one cache entry. It saves the finished builds even
if a later package fails, so that the next run does not build them again. A pull request
can read the cache of `main`, but `main` can never read the cache of a pull request.

## When a package needs a new revision

- An update of a library that stays compatible: only that package gets a new release. The
  tests run with the published archives of its dependents.
- A new install name, a removed symbol, or a lower compatibility version: every package that
  loads the library needs a new revision too.
- A change of a build dependency: every package that contains it needs a new revision.
- A new platform for a version that is published: a new revision, because nobody can add
  files to a release that never changes.
- A new Xcode or SDK: nothing.

Headers of a runtime dependency do not count as a part of the dependent. For example,
`zlib.h` changes in every version of zlib, because it has the version number. If that
counted, every update of zlib would need a new release of libpng.

No check can find a change of the ABI that keeps all names, such as a new field in a
public struct. If the release notes of a library mention one, raise the revisions of its
dependents by hand.

### Check a set of releases

These rules need only the manifests. [`src/set.ts`](../src/set.ts) applies them in CI, and
a project that pins exact releases in a lockfile can do the same. For the platform in
question, take every package of the set and every entry of its `dependencies`:

1. Exactly one release with that `name` must be in the set. Several releases of one package are
   alternatives, and are only allowed if nothing in the set depends on that name.
2. If the package in the set has the same `tag` as the entry, its archive must have the
   digest in `archiveSha256`.
3. For the kind `runtime`:
   - The pair of version and revision must not be lower than that of the entry. Compare
     versions number by number, so that 1.10 is higher than 1.9. Compare revisions only
     if the versions are equal.
   - For every library of the entry, the package must have a library with the same
     `installName`. Its `compatibilityVersion` must not be lower, and its `symbols` must
     include all symbols of the entry.
4. For the kind `build`, the `tag` must be the same, because the dependent contains that
   exact release.
5. The `deploymentTarget` of the dependency must not be higher than that of the
   dependent.

The deployment target of each package must also not be higher than the one that the
project supports.

## How a build is isolated

A build that finds a library of the build machine often works there and fails somewhere
else. Several measures prevent that:

- Each build has a new work directory with its own home and temporary directory. Each
  dependency is unpacked into its own prefix there, and compiler flags point only to the
  declared ones.
- The environment is empty except for the variables that the build sets. `PATH` has only
  Xcode and the directories of the system.
- Every command runs in `sandbox-exec`. It has no network, except for
  [tests that need sockets](#tests-that-need-sockets). It can only write to its work
  directory and to devices. It cannot read files of the user or run their programs, and
  the same goes for Homebrew, MacPorts, Nix, `/usr/local`, and `/Library/Frameworks`. If
  the sandbox does not start, the build stops.
- The source and the downloaded tools are compared with their checksums before the sandbox
  starts. The tools are unpacked inside of it, into the work directory. Only the commands of the
  recipe have them in `PATH`.
- Builds are never cross-compiled. Each platform builds on its own hardware, so that the
  tests of the package run too.

Apple calls `sandbox-exec` deprecated, but Homebrew and Nix depend on it too.
The sandbox protects from accidents. It is not made to stop malicious code.

A configure script can still see that a file in `/opt/homebrew` exists, because only its
content is hidden. If it then uses the file, the build fails.

### Tests that need sockets

The tests of some packages start a server and connect to it. Their recipes set `localSockets`, and
then the whole build of that package can use sockets on the addresses of this Mac and below its work
directory. It still cannot contact other computers.

In the language of the sandbox, `localhost` means every address of the Mac, and there is nothing
narrower. So while such a build runs, other computers in the network can reach a test server that
listens on all addresses, unless a firewall prevents it. We accept that. All other packages have no
network at all.

The path of a socket can have at most 104 bytes, and the work directory alone can need most of them. So
`TMPDIR` of these builds is a link in `/private/tmp` with a short, random name, which leads to the
temporary directory in the work directory. The build removes it at the end, also after a failure. If
you stop a build with Ctrl-C, the link can stay behind as `/private/tmp/ebd-*`. It does no harm, and you
can delete it.

Many tests of GnuTLS ask `netstat` if their server listens. On macOS 27, `netstat` leaves out these
sockets if a program that started it, directly or not, has only an ad hoc signature. Then each of
these tests waits for three minutes, and fails with `Server ... did not come up`. The bash of Homebrew
is such a program, and other programs of Homebrew can be too, such as its `mise`. If you see
this, start the build from the Terminal, with the `mise` that the project of Mise itself offers.

## Checks before a package is accepted

A build enters the store only after all of these:

- The tests of the package itself pass.
- The archive has exactly the declared files. Links stay inside the package, and every
  file comes from the directory that the build installed into, or from the source.
- Each static library in `supportArchives` has only 64-bit objects for the right
  architecture. Their deployment target can be lower than the configured one, because the
  linker accepts that.
- No file contains the path of the work directory, Xcode, the SDK, Homebrew, MacPorts, or
  Nix. A `.pc` file contains no absolute path at all.
- Each library is for the right architecture, has exactly the configured deployment
  target, and has a valid signature. The signature is ad hoc, so it has no identity.
- Each library loads only the system library, other libraries of the same package, and
  what the recipe declares. For example, libpng fails if it loads the zlib of macOS. A
  declared runtime dependency that is not loaded fails too.
- The symbol table has every symbol that the dynamic linker binds. Tools such as `strip`
  can remove an import from it while the binding stays, and then the other checks and the
  manifest would miss the symbol. `dyld_info` of Xcode lists the bindings.
- Each imported symbol names the library that it comes from. Some build tools leave this
  to the dynamic linker, and then any library in the process could provide it.
- The oldest supported system has every function that the libraries import.

Some packages are exceptions to the first point, because their source has no tests, or only tests
that need more programs, or because some tests cannot pass here. `test/consumer` uses all of them
too.

| Package      | Instead of its own tests                                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| libgccjit    | Compiles and runs an example. [Its section](#how-it-is-built) says why                                                             |
| libwebp      | Encodes a picture without loss, decodes it, and compares both                                                                      |
| lerc         | The test program of the project, which a patch adds to its build                                                                   |
| zstd         | The tests of the library, with less time for random input, and without the program                                                 |
| sqlite       | Runs statements with full-text search and an R-tree, and compares the result                                                       |
| tree-sitter  | Nothing. The tests need Rust and downloads, so only `test/consumer` uses the library                                               |
| libunistring | All tests. A patch changes a letter in the input of eight, because of [the iconv of macOS](#iconv)                                 |
| p11-kit      | The tests, without those of the trust module. Three tests only pretend to be setgid programs, because the sandbox cannot run these |
| gnutls       | The tests, without the ones that need [programs or features that are not here](#what-is-not-tested)                                |
| dbus         | The tests that need no GLib. Most need a library that is not safe to ship, so they have their own build                            |

### Functions that are too new

The field for the oldest system in a library is only a promise of the build. A function
that came later still makes the program fail when it starts.

The compiler warns about such functions only if it sees the declaration in the SDK. A
configure script that just tests whether a function links finds it in a new SDK. Code
that declares the function itself also gets past the warning. So the build asks again at
the end: it lists every symbol that a library really imports from the system, writes a C
file that uses each of them, and compiles it for the deployment target with these
warnings as errors.

This has limits:

- It also rejects a function that the code uses only after a check at run time, because
  the import looks the same. The recipe has to turn off that use.
- A symbol that no header declares fails. The check includes common headers, and the ones
  that the recipe names for each of its `systemLibraries`. A short list in
  [`availability.ts`](../src/build/macos/availability.ts) has the exceptions that the
  compiler and the linker add by themselves. Other packages can need more of them. Before you
  add one, look up since when macOS has it.
- It works for C names. The next section is about C++.
- It trusts Apple's headers, and it cannot see a function that changed its behavior.

If the warnings make a check of a configure script fail wrongly, set the result of that
check in the recipe.

### Functions of the C++ library

The C file cannot use C++ functions, because their names in a library depend on their
types. So the build compares every import from the C++ library of macOS with a list in
[`cxx.ts`](../src/build/macos/cxx.ts), and reports all names that are missing. The list
has only what the packages need, and only names that macOS 11 already has for both
architectures. The file says how to look a name up.

The headers of the C++ library decide which functions become part of a package, and which
ones it imports. So another version of Xcode can need more names, although the source is
the same.

## Use a package

An archive has `include/`, `lib/`, and `share/licenses/<name>/` at the top, without a
directory around them. The intended layout is one prefix with all archives unpacked into
it, but only one version of each package. `test/consumer` tests that, with a separate prefix for
each version of Tree-sitter.

- The install name of a library has only its ABI version, such as `@rpath/libz.1.dylib`.
  A program needs an rpath to the directory of the libraries.
- Libraries find each other in their own directory, through the rpath `@loader_path`.
- The `.pc` files find the prefix from their own location.
- To copy a library into an application, take the file with the ABI name, such as
  `lib/libz.1.dylib`. The names for the linker, such as `libz.dylib`, are links to it.
- If something changes a library, sign it again.

Each package can also have its own prefix. Then list the `lib/pkgconfig` directory of each
one in `PKG_CONFIG_PATH`, and give the program an rpath for each `lib` directory. The tests
cover this only for Tree-sitter, which has no dependencies.

`manifest.json` has the field `schemaVersion`, which goes up with every incompatible change
of the format. For each platform it has the digest of the archive, the deployment target,
the toolchain and its flags, the exported symbols of each library, the static libraries
that the package reads at run time, and what the package uses from its dependencies.
Paths of the build machine appear as `<work>` and `<sdk>`.

Entries in an archive are sorted, and have a fixed owner and time. This keeps differences
small, but two builds do not give the same bytes.

## libgccjit

libgccjit is the part of GCC that Emacs uses for native compilation. It is not only a
library: it runs an assembler and a linker, and it needs files for them.

### How it finds its files

GCC looks for its files in the directory that it was configured for, and that does not
exist on another computer. A patch lets the library find out where it is itself, and pass
the directory `gccjit` beside it to the linker. This directory has three static libraries:

| File            | Content                                                 |
| --------------- | ------------------------------------------------------- |
| `libgcc.a`      | Functions for what the processor has no instruction for |
| `libemutls_w.a` | Functions for thread-local variables                    |
| `libheapt_w.a`  | Functions for pointers to nested functions              |

GCC always passes all three to the linker, so it cannot link a library if one is missing.

The name of the directory has no dot, because `codesign` rejects such directories in an
application.

The library still contains the directory from the configuration, and searches it. That is
`/var/empty`. Every Mac has it, it is empty, and only root can write to it, so nobody can
leave files there for GCC to find.

The SDK comes from `SDKROOT`. If that is not set, another patch asks `/usr/bin/xcrun`, as
the compilers in `/usr/bin` do. The assembler and the linker come from `PATH`. In
`/usr/bin` they are wrappers for the same developer tools that `xcrun` uses.

### Which macOS compiled code needs

`MACOSX_DEPLOYMENT_TARGET` decides it. Without it, GCC takes the major version of the
running system, such as 27.0 on every macOS 27. GCC must know how the version of the kernel
translates to that, so a later major version of macOS can need an update of GCC. Two patches
have the fix for macOS 27.

### How it is built

- The source is GCC 16.2.0 with four patches. The largest one adds Apple silicon, which no
  release of GCC supports. It comes from the maintainer of GCC for macOS.
- Only the compiler for libgccjit is built, once, with Clang and the C++ library of macOS. The
  usual way builds GCC three times, and then needs its own C++ library.
- The build pretends to run on macOS 12. Otherwise the defaults of GCC would come from the
  system of the build machine.
- The tests of GCC need DejaGnu, which macOS does not have. Instead, the build compiles and
  runs an example from the documents of GCC. `test/consumer` does more: it moves the
  libraries, compiles in memory and to a file, and loads that file in another process.

### In an application

Put the directory `gccjit` into the resources, and a relative link to it beside the
libraries:

```text
Contents/Frameworks/libgccjit.0.dylib
Contents/Frameworks/gccjit -> ../Resources/gccjit
Contents/Resources/gccjit/*.a
```

libgccjit finds its files through the link. They are resources, so the signature of the
application covers them, and `codesign` finds a changed file. Only the libraries need
signatures of their own. Sign them first, and then the application.

Do not put the directory itself into `Contents/Frameworks`. `codesign` treats every file
there as code, so each static library would need its own signature. It is not a Mach-O file,
so `codesign` stores that signature in extended attributes. Some archives do not keep these,
such as those of `zip -X`, and then the signature of the application is not valid any more.

### Limits

- The linker signs compiled code only ad hoc. A program with the hardened runtime may refuse
  to load it, unless it has the entitlement that disables library validation.
- A thread-local variable, from `gcc_jit_lvalue_set_tls_model`, makes GCC 16.2 crash, and the
  whole program with it. This is a defect of GCC: libgccjit does not declare a function that
  GCC needs for them on macOS. To avoid it, call `gcc_jit_context_get_builtin_function` with
  `__builtin___emutls_get_address` before the context is compiled. If the variable is
  exported, also give it an initial value, even if that is zero. Nothing avoids the crash for
  an imported thread-local variable, so do not use one.
- Compiled libraries have no usable debug information. `GCC_JIT_BOOL_OPTION_DEBUGINFO` works,
  but the information stays in a temporary object file, which GCC deletes. The driver option
  `-g` fails with `ld: unknown options: -idsym -dsym`, because the package does not have the
  program `collect2` of GCC, which would handle these options.
- GCC runs inside of the program that uses it, and does not restore what it changes there.
  It installs its own handlers for `SIGINT`, `SIGHUP`, `SIGTERM`, and `SIGPIPE`, unless the
  program ignores them, and it sets `SIGCHLD` to the default.
- If another signal interrupts GCC while it waits for the assembler or the linker, it does
  not wait again, and ends the whole program. A handler with the flag `SA_RESTART` avoids
  this.

## Image and data libraries

The packages have at least the optional features of the libraries of Nix that the
[builds of Emacs](https://github.com/jimeh/build-emacs-for-macos) used before. This is also why
some packages have more than Emacs itself calls. When you add or update a package, compare its
options with the recipe in Nixpkgs. Other optional features are off, because each one costs
another package or more code to keep up to date.

This does not bring back what a newer version removed. libxml2 no longer exports the functions
`xmlUCS*`, and zstd has no `ZSTD_copyCCtx` and `ZSTD_copyDCtx`. Emacs 29 to 32 call none of them.

By default, Emacs for macOS decodes images with the system before it uses these libraries. The
option `--with-native-image-api` is on, and Emacs 29 to 32 then decode JPEG, PNG, GIF, and TIFF
that way. So libjpeg-turbo, libtiff, and giflib only do this work in an Emacs that was configured
with `--without-native-image-api`.

Some features only come from another package or a patch:

- libtiff uses xz, zstd, lerc, and libwebp for more kinds of compression, and libdeflate for speed.
  Nothing else needs xz, zstd, lerc, and libdeflate today.
- libpng has the patch of the project libpng-apng for animated PNG files. An update of libpng has
  to wait until there is a patch for that version.

These are left out. Except for the first one, they are also not in the libraries of Nix that the
builds of Emacs used, or not in the application:

| Package       | What is left out                                        | What a user of Emacs loses                                   |
| ------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| sqlite        | `fts3_tokenizer` with values in the text of the SQL     | Only this form, which SQLite calls unsafe. Bound values work |
| sqlite        | STAT4, ICU, and `LIMIT` for `UPDATE` and `DELETE`       | SQL that uses these                                          |
| libtiff       | JBIG                                                    | TIFF files with this kind of compression, mostly from fax    |
| libjpeg-turbo | The TurboJPEG API                                       | Nothing. Emacs uses the API of libjpeg                       |
| libwebp       | libwebpmux, which writes animations, and libwebpdecoder | Nothing. Emacs only reads WebP                               |
| lcms2         | The plugins with the GPL license                        | Some speed                                                   |
| libxml2       | Compressed files, and ICU                               | Encodings that only ICU knows. Emacs passes the text itself  |

- libxml2 uses the iconv of macOS for all encodings that it does not know itself.
- libxml2 looks for the default catalog in `/etc/xml/catalog`, which macOS does not have.
  `XML_CATALOG_FILES` can name others.
- SQLite can load extensions, which the one of macOS cannot. That is the reason for the package.
  It overwrites deleted data with zeros, and accepts more variables and deeper expressions than
  usual, as in Nix.
  Its syntax for queries of FTS3 and FTS4 is the one with parentheses, as in the SQLite of macOS.
- `libwebpdemux.pc` also names libwebp. Emacs 29 and 30 ask only for the first one, and use both.

## TLS and D-Bus libraries

GnuTLS needs nettle, GMP, libtasn1, libunistring, libidn2, p11-kit, and zlib. libdbus needs nothing.
Like the image and data libraries, they do at least what the libraries of Nix did in the
[builds of Emacs](https://github.com/jimeh/build-emacs-for-macos), except for what this section names.

### Paths in the libraries

None of these paths is in the prefix, because nobody knows it when the library is built.

| Package | Path                                            | Use                                                            |
| ------- | ----------------------------------------------- | -------------------------------------------------------------- |
| gnutls  | `/etc/ssl/cert.pem`                             | The certificates that it trusts                                |
| gnutls  | `/etc/gnutls/config`, `/etc/gnutls/pkcs11.conf` | Configuration of the administrator                             |
| p11-kit | `/etc/pkcs11`, and `~/.config/pkcs11`           | Configuration of the administrator and of the user             |
| p11-kit | `/var/empty`                                    | Configuration and modules of other packages, so there are none |
| p11-kit | `/run`, `/var/run`                              | Sockets of its server, which the package does not have         |
| dbus    | `/var/run/dbus/system_bus_socket`               | The system bus. This is the path in the specification          |
| dbus    | `/var/lib/dbus/machine-id`, `/etc/machine-id`   | The ID of the machine, if there is one                         |
| dbus    | `/tmp`                                          | Sockets of servers                                             |

A module for a smart card can still be used. Name it with its absolute path in the configuration of
p11-kit. An application with the hardened runtime needs the entitlement
`com.apple.security.cs.disable-library-validation` to load it.

### Certificates

`gnutls_certificate_set_x509_system_trust` uses the certificates in `/etc/ssl/cert.pem`, which is a part of
macOS, and those that a module of p11-kit marks as trusted.

By default, GnuTLS for macOS would read the keychain instead. It adds every certificate that has a
trust setting, and does not look at the setting. So it would also trust a certificate that the user
marked as never to be trusted. That is why it is off. The consequence is that a certificate that a
company or a user added to the keychain is not trusted. Emacs can read it from a file in
`gnutls-trustfiles`.

The library of Nix found no certificates on a Mac without Nix, unless `NIX_SSL_CERT_FILE` named a file.
Only Nix has that variable, and this library ignores it.

### Addresses of a bus

- `DBUS_SESSION_BUS_ADDRESS` and `DBUS_SYSTEM_BUS_ADDRESS` work as everywhere.
- Without the first one, libdbus asks launchd for the socket of the session bus. It runs `launchctl`
  from `PATH` for that, and also does so when a program only wants the system bus. The variable in
  launchd is `DBUS_LAUNCHD_SESSION_BUS_SOCKET`, which the service of Homebrew's D-Bus sets.
- Before libdbus runs `launchctl`, it closes all files in the new process. Upstream tries every number up
  to the limit of open files, so a program with a very high limit hangs for minutes. A patch closes only
  the files that are open.
- Emacs refuses to use the session bus if `DBUS_SESSION_BUS_ADDRESS` is not set. Set it to
  `launchd:env=DBUS_LAUNCHD_SESSION_BUS_SOCKET`, and libdbus asks launchd too.
- The address `autolaunch:` is an error. It only starts a bus through X11, which is off.
- The system bus of Homebrew has its socket in the directory of Homebrew, so it needs
  `DBUS_SYSTEM_BUS_ADDRESS`.

Only the Meson build of D-Bus supports launchd, so the recipe uses Meson and Ninja.
[`tools.ts`](../src/build/macos/tools.ts) has the last version of Meson that works with the Python of
Xcode.

### libffi

p11-kit uses the libffi of macOS. It has all functions that p11-kit needs since macOS 10.15. p11-kit
first uses 64 functions that are compiled into it, and libffi only for more modules at the same time.
libffi creates functions at run time, but this needs no entitlement. `test/consumer` checks both with the
hardened runtime.

### iconv

libunistring and libidn2 use the iconv of macOS. Since macOS 14.4, it replaces a character that the
other encoding does not have with a similar one, and reports no error. For example, it converts `ł` to
`l` for ISO 8859-1. It still reports an error for a character without a similar one, such as `€`. The
configure scripts call that broken, and would then build libraries that convert nothing. So the recipes
set the result of this check, which also makes it independent of the build machine.

Eight tests of libunistring convert `ł` and expect an error. A patch replaces it with `ˇ`, which has no
similar character, so the tests still check how the library handles such an error. GnuTLS and Emacs do
not use these functions.

### What is left out

| Package | What is left out                                 | What a user of Emacs loses                                                                            |
| ------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| all     | Translations                                     | Nothing that worked. The messages were in English before, because the application had no translations |
| gnutls  | Brotli and Zstandard for certificates            | Nothing. A server then sends them with zlib, or not compressed                                        |
| gnutls  | DANE, TPM, and the C++ library                   | Nothing. Emacs does not use them                                                                      |
| p11-kit | The trust module, the server, and the programs   | Nothing. The application did not have them                                                            |
| dbus    | The bus, its programs, and the start through X11 | Nothing. The bus always came from another package                                                     |

## Add a package

1. Create `recipes/<name>/recipe.ts`, and add it to
   [`recipes/index.ts`](../recipes/index.ts). Start with `revision: 1`. Compare the checksum
   of the source with one that the project publishes somewhere else.
2. Declare every library that it uses. Use a package of this repository if there is one, and
   `systemLibraries` for a library that macOS has, with the headers that declare what the
   package uses from it.
3. Turn on the optional features that the recipe in Nixpkgs has, and turn off the others. See
   [image and data libraries](#image-and-data-libraries). Also turn off everything that
   configure would turn on only if it finds a library.
4. Use `configureMake` for packages with a `configure` script, `cmake` or `meson` for packages that
   need these, or call `run` for each command. Set `localSockets` only if
   [the tests need sockets](#tests-that-need-sockets). Add a helper to
   [`src/build/steps.ts`](../src/build/steps.ts) when the first package with another build
   system comes. If a program is missing, add it to
   [`tools.ts`](../src/build/macos/tools.ts), and name it in `downloadedTools`.
5. Run `mise run build <name>`. The error messages say what is not declared. A failed build
   keeps its work directory in `.build/work`.
6. Read the list of files that are not shipped, and declare what is missing.
7. Add the package to `test/consumer` if it needs more than the checks above, and to the
   table in the README.

Patches are files beside the recipe. Say at the top of each one what it is for, and
when it can go away.

## Add a platform

Recipes, manifests, and archives name their platforms, such as `macos-arm64`. The code that
needs macOS is in `src/build/macos`: the toolchain, the sandbox, and everything about its
library format. Linux or Windows would get a directory beside it with the same tasks, and
[`build.ts`](../src/build/build.ts) would choose between them. The build key, the store, the
checks of a set, and publishing do not depend on the system.

There is no interface for this today, because one platform cannot show what it should look
like. The names of the library fields in the manifest come from macOS, so another platform
may need a new `schemaVersion`.

## What is not tested

- **macOS 12, 13, and 14.** GitHub has no runners with them. CI builds on macOS 26, and uses
  the archives on macOS 15 and 27, and on Intel only on macOS 15. For older systems there
  are only the checks of the deployment target and of imported functions.
- Archives in separate prefixes, if they depend on each other.
- The test suites of SQLite and Tree-sitter.
- The test suite of GCC, and libgccjit with only the Command Line Tools.
- The tests of GnuTLS that need something that macOS or this build does not have: SoftHSM, `datefudge`,
  `socat`, `ldd`, `cmocka`, the trust module of p11-kit, Brotli, Zstandard, SRP, SSL 3.0, or the FIPS
  mode. They skip themselves. A patch does the same for one test of OCSP, because the `openssl` of macOS
  does not know an option that it needs. For 16 of its 25 fuzz tests, the source archive has no data.
- The tests of D-Bus that need GLib.
- A real smart card, the bus of Homebrew, and a TLS connection to another computer.
- p11-kit in a program that is really setgid.
- That two builds give the same bytes. They do not.
