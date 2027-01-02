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

[Packaging](packaging.md) explains how to add and update packages, and what a recipe is.
[Use the archives](usage.md) explains what is in a release.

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
Entries in an archive are sorted, and have a fixed owner and time, but this only keeps the
differences small.

CI keeps the store of each platform in one cache entry. It saves the finished builds even
if another package fails, or if a new push cancels the run, so that the next run does not build
them again. An entry appears in the store, and disappears from it, with a single `rename`. So the
store has only complete entries, whenever a run is stopped. After a cancellation, CI first ends the
program that writes to the store, and saves the store before it does anything else, because GitHub
gives it only 5 minutes. If that program does not end, CI saves nothing. A pull request can read the
cache of `main`, but `main` can never read the cache of a pull request.

## Packages are built at the same time

A package can start when all packages that its build unpacks are ready. If there is a free slot, the
first such package gets it. `BUILD_PACKAGES` is the number of slots, and the default is 2.
`BUILD_JOBS` is the number of processors for the whole run, and each slot gets an equal part of it. If
it is lower than the number of slots, there are only as many slots. A slot gets no more when the others
are empty. In CI, `BUILD_JOBS` is higher than the number of processors, because most tests leave
processors idle. The build lowers its own priority, so that you can still use the Mac.

The upstream tests of packages that use Make or Meson run with as many processes as the compiler. Twice
as many did not make the tests of glib and GnuTLS clearly faster on the runners of CI, and some of these
tests are sensitive to load. Packages that use CMake run one test at a time.

After a failure, nothing new starts. The builds that already run can finish, and enter the store if they
pass all checks. Then the run fails, and names every package that failed.

The output of each build, and the addresses of its downloads, go to the file `build.log` in its work
directory. The terminal shows when a build starts. When it ends, the terminal shows its whole log in one
piece, and then how it ended. In GitHub Actions, each log is a group that you can open. The printed log
is deleted. So a log that is still there belongs to a build that never ended, and CI prints the last
lines of it after a cancellation or a timeout.

The number of slots and processors is not part of the build key, because it does not change what a build
makes.

## Check a set of releases

Not every combination of releases works together. These rules decide it, and need only the manifests.
[`src/set.ts`](../src/set.ts) applies them in every build, and a project that pins exact releases in a
lockfile can do the same. For the platform in question, take every package of the set and every entry
of its `dependencies`:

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
- The source, the downloaded tools, and the crates of Rust are compared with their checksums
  before the sandbox starts. The tools are unpacked inside of it, into the work directory.
  Only the commands of the recipe have them in `PATH`.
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

| Package      | Instead of its own tests                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| libgccjit    | Compiles and runs an example. [Its section](packages.md#how-libgccjit-is-built) says why                                             |
| libwebp      | Encodes a picture without loss, decodes it, and compares both                                                                        |
| lerc         | The test program of the project, which a patch adds to its build                                                                     |
| zstd         | The tests of the library, with less time for random input, and without the program                                                   |
| sqlite       | Runs statements with full-text search and an R-tree, and compares the result                                                         |
| tree-sitter  | Nothing. The tests need Rust and downloads, so only `test/consumer` uses the library                                                 |
| jansson      | The tests. The one that compares the exported symbols with a list skips itself, because it looks for a library with the ending `.so` |
| libunistring | All tests. A patch changes a letter in the input of eight, because of [the iconv of macOS](packages.md#libunistring-and-libidn2)     |
| p11-kit      | The tests, without those of the trust module. Three tests only pretend to be setgid programs, because the sandbox cannot run these   |
| gnutls       | The tests, without the ones that need [programs or features that are not here](#what-is-not-tested)                                  |
| dbus         | The tests that need no GLib. Most need a library that is not safe to ship, so they have their own build                              |
| glib         | The tests, without the one of the trash, which would write into the trash of the user. GLib itself leaves out five on macOS          |
| graphite2    | The tests, without six that compare the result with a stored one. They need fontTools for Python                                     |
| gdk-pixbuf   | The tests, without five. [Two of them](#tests-that-use-too-much-memory) use too much memory, and three need `glib-compile-resources` |
| dav1d        | The tests that compare the assembly code with the code in C. The build downloads checkasm for them. No tests decode a video          |
| harfbuzz     | The tests. One of them no longer uses the shaper of CoreText, which macOS 27 changed                                                 |
| cairo        | The tests that draw into images in memory. Those with text, and five with old pictures, have to fail                                 |
| pango        | The tests. [Some of them](#tests-of-pango-with-coretext) are allowed to fail, or skip themselves                                     |
| librsvg      | The tests. Those that compare a picture with text skip themselves, because CoreText gives letters other widths than FreeType         |

### Tests of Pango with CoreText

These tests are allowed to fail, because Pango cannot do with CoreText what they expect: to add a font from a
file, to describe the small caps of a font as a feature, and to use a font after its font map is gone. The tests of
itemizing skip themselves, because macOS does not have the font Cantarell.

### Tests that use too much memory

`pixbuf-fail` and `pixbuf-randomly-modified` of gdk-pixbuf must never run on macOS without a limit. They read a
damaged PNG file that claims to have 935820 by 854554 pixels. The library asks for memory for all of them, and
macOS does not refuse. Each test used about 180 GB before the disk was full of swap files, and then every
program on that Mac had problems. The tests set a limit for themselves with `RLIMIT_DATA`, but macOS ignores it.

This is also true for the library: a program that opens such a PNG file with gdk-pixbuf can use all memory. Emacs
does not open files with it.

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
- It works for C names and for classes of Objective-C. The next section is about C++. A library does not
  import the methods of Objective-C by name, so for these there is only the warning of the compiler,
  which is an error in every build.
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
- Text in cairo and librsvg, compared with stored pictures. Those have the letters of FreeType. librsvg tests
  the layout of text with a special font. `test/consumer` checks that an SVG image has text in ten scripts,
  that macOS has fonts for them, and that librsvg joins Arabic and Devanagari letters.
- The tests of dav1d that decode videos. The videos are in another repository. `test/consumer` decodes one small
  AVIF picture.
- 180 of the 723 pictures in the tests of librsvg, because they have text.
- A real smart card, the bus of Homebrew, and a TLS connection to another computer.
- p11-kit in a program that is really setgid.
- That two builds give the same bytes. They do not.
