# Packaging

This document is for everyone who adds or updates a package of this repository. [Design](design.md)
explains how a build works, and [Releases](releasing.md) explains how to publish the result.

## Add a package

1. Create `recipes/<name>/recipe.ts`, and add it to
   [`recipes/index.ts`](../recipes/index.ts). Start with `revision: 1`. Compare the checksum
   of the source with one that the project publishes somewhere else.
2. Declare every library that it uses. Use a package of this repository if there is one, and
   `systemLibraries` for a library that macOS has, with the headers that declare what the
   package uses from it.
3. Turn on the optional features that the recipe in Nixpkgs has, and turn off the others.
   [Which features the packages have](packages.md#which-features-the-packages-have) says why. Also
   turn off everything that configure would turn on only if it finds a library.
4. Use `configureMake` for packages with a `configure` script, `cmake` or `meson` for packages that
   need these, or call `run` for each command. Set `localSockets` only if
   [the tests need sockets](design.md#tests-that-need-sockets). Add a helper to
   [`src/build/steps.ts`](../src/build/steps.ts) when the first package with another build
   system comes. If a program is missing, add it to
   [`tools.ts`](../src/build/macos/tools.ts), and name it in `downloadedTools`.
5. Run `mise run build <name>`. The error messages say what is not declared.
   [If a build fails](#if-a-build-fails) has more help.
6. Read the list of files that are not shipped, and declare what is missing.
7. Add the package to `test/consumer` if it needs more than the
   [checks of the build](design.md#checks-before-a-package-is-accepted).
8. Run `mise run build` and `mise run test`. Then run the build again. It must report every package as
   `reused` or `published`.
9. Document the package:
   - If Emacs itself uses it, add it to the table in the [README](../README.md#packages). Otherwise add
     it to the [libraries that other packages need](packages.md#libraries-that-other-packages-need).
   - Look at the lists in [Use the archives](usage.md): packages without a `.pc` file, libraries that the
     `configure` script of Emacs does not find with `pkg-config`, and packages that need more attention.
   - Add what a user has to know to [Packages](packages.md): a section if it needs something or behaves
     differently, its [absolute paths](packages.md#absolute-paths-in-the-libraries), and
     [what is left out](packages.md#what-is-left-out).
   - If the build does not run all of its tests, add that to the
     [list of exceptions](design.md#checks-before-a-package-is-accepted), and what nothing tests to
     [what is not tested](design.md#what-is-not-tested).

Patches are files beside the recipe. Say at the top of each one what it is for, and
when it can go away.

## Update a package

1. Change `version` and the source in the recipe, and set `revision` to 1. Compare the checksum with
   one that the project publishes somewhere else.
2. Look at each patch. The top of the file says when it can go away.
3. Compare the optional features with the recipe in Nixpkgs again, and read the release notes. Look
   for a change of the ABI, because [no check finds all of them](#when-a-package-needs-a-new-revision).
4. Raise the `revision` of the dependents that
   [need a new one](#when-a-package-needs-a-new-revision).
5. Run `mise run build` and `mise run test`, and change the version in the README or in
   [Packages](packages.md).

An update of libpng has to wait until the project libpng-apng has a patch for that version. An update of
GCC needs the branch for Apple silicon of the new version.

An update of glib or libdatrie also needs the new version in [`tools.ts`](../src/build/macos/tools.ts). Other
packages use programs from the same source: `glib-tools` and `trietool`. An update of dav1d needs the version of
`checkasm` that its file `subprojects/checkasm.wrap` names.

To publish the same version again, for example with another patch, raise only its `revision`. The build
stops if the recipe of a published package declares something else without that.

## If a build fails

- The output of a build is in `.build/work/<name>-*/build.log` while it runs. When the build ends, also
  after a failure, its whole log is printed, and the file is deleted.
- A failed build keeps its work directory in `.build/work`.
- Other packages can still be building after a failure. The run waits for them, and the last lines name
  every package that failed.
- If a check finds a function that is too new, or a symbol that no header declares,
  [Functions that are too new](design.md#functions-that-are-too-new) says what to do.
- If Meson reports `TIMEOUT` for a test, or stops with a `PermissionError` in `_kill`, a test was slower than
  its limit. Every test gets five times the limit that its package sets, or less if that would be over half an
  hour, but never less than that limit. A recipe can set `timeoutMultiplier` to replace the five. glib does.
- If a test of a new package takes long, look at its memory. On macOS, a test can fill the whole disk with swap
  files. [Two tests of gdk-pixbuf](design.md#tests-that-use-too-much-memory) did.
- If tests of GnuTLS fail with `Server ... did not come up`, look at the program that started the build.
  Many of these tests ask `netstat` if their server listens. On macOS 27, `netstat` leaves out these
  sockets if a program that started it, directly or not, has only an ad hoc signature. Then each of these
  tests waits for three minutes, and fails. The bash of Homebrew is such a program, and other programs of
  Homebrew can be too, such as its `mise`. Start the build from the Terminal, with the `mise` that the
  project of Mise itself offers.

## Recipes

A recipe is a TypeScript object in `recipes/<name>/recipe.ts`. It declares facts, such as
the source with its checksum, the dependencies, and the files to ship. Its function
`build` has the steps. TypeScript checks the names of packages, and
[`src/recipe.ts`](../src/recipe.ts) describes all fields.

Make a new field optional, and set it only where a package needs it. A field in every recipe
would change the [data digest](design.md#which-packages-are-built) of every published package.

A library in Rust names its `Cargo.lock` in the field `cargoLock`. The build then downloads the crates, so that
Cargo needs no network. `writeCrateLicenses` collects their licenses, and the recipe has to ship both files.
librsvg is the example.

The license of a package often does not name the owners and licenses of single files. `writeNotices` collects the
license files and the comments about copyright in the directories of the code, and the recipe has to ship
`NOTICES.txt`. The option `unicode` adds the license of Unicode, for code with tables that are made from its data. If a
comment names another license whose text is not in the source, a patch adds the text. Pango is the example for both.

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

The [text digest](design.md#which-packages-are-built) covers the whole directory of the recipe. So
after an update of one version, every build warns that the recipe of the other, published version
changed. The warning stays until that version has a new release too. During that time, a real
change of its build steps gives the same warning, so look at the difference before you ignore it.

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
