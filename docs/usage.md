# Use the archives

This document is for everyone who builds Emacs or another program with the archives. The
[README](../README.md#quick-start) has the commands for a quick start.

## What a release has

Each version of a package has its own release. The tag has the name, the version, and the revision
of our recipe, such as `libpng-1.6.59-r2`. A higher revision replaces a lower one of the same
version. A release never changes after it is published, so you can pin its tag.

| File                                                    | Content                                                                |
| ------------------------------------------------------- | ---------------------------------------------------------------------- |
| `<tag>-macos-arm64.tar.xz`, `<tag>-macos-x86_64.tar.xz` | The archive for each platform                                          |
| The source archive, such as `libpng-1.6.59.tar.xz`      | What the package was built from                                        |
| `*.patch`                                               | Our patches, if there are any                                          |
| `manifest.json`                                         | Describes the archives, and [what they were built with](#the-manifest) |
| `SHA256SUMS`                                            | The checksums of all other files                                       |

GitHub shows the label "Latest" on one of the releases. It means nothing here, because the releases
belong to different packages.

## Verify an archive

`SHA256SUMS` finds a damaged download. Every release has a file with this name, so keep the files of
each release in their own directory:

```bash
shasum -a 256 --check --ignore-missing SHA256SUMS
```

The checksums come from the same place as the archive, so they do not show who made it. The
attestation does. This needs the [GitHub CLI](https://cli.github.com), and proves that the release
workflow of this repository built the archive from `main`:

```bash
gh attestation verify libpng-1.6.59-r2-macos-arm64.tar.xz \
  --repo jimeh/emacs-build-deps \
  --signer-workflow jimeh/emacs-build-deps/.github/workflows/release.yml \
  --source-ref refs/heads/main
```

Only the archives have this attestation. To check any file of a release, compare it with the
release that GitHub locked:

```bash
gh release verify-asset libpng-1.6.59-r2 manifest.json --repo jimeh/emacs-build-deps
```

If you download packages in a script, pin the tag and the digest of each archive instead, and compare
the digest in every build. `build-emacs-for-macos` does this with its
[`build-deps.lock.json`](https://github.com/jimeh/build-emacs-for-macos/blob/master/build-deps.lock.json).

## Unpack and compile

An archive has `include/`, `lib/`, and `share/licenses/<name>/` at the top, without a directory
around them. Unpack all archives into one directory, the prefix. This is the layout that we test. Use
only one version of each package in a prefix, because their files have the same names.

A package also needs its dependencies, and what those need. The `dependencies` in its manifest name
the releases that it was built with. `pkg-config` also reads the `.pc` files of most dependencies, so
unpack all of them before you compile.

- **Compiler flags:** `pkg-config` has them, if `PKG_CONFIG_PATH` has the directory `lib/pkgconfig`
  of the prefix. The `.pc` files find the prefix from their own location, so you can move it.
- **Packages without a `.pc` file:** giflib, libgccjit, and libunistring. Name the directories
  yourself, for example for libgccjit:

  ```bash
  cc -o program program.c -I/path/to/prefix/include -L/path/to/prefix/lib -lgccjit \
    -Wl,-rpath,/path/to/prefix/lib
  ```

- **rpath:** the install name of a library has only its ABI version, such as `@rpath/libz.1.dylib`. So
  a program needs an rpath to the directory of the libraries. They find each other in their own
  directory, through the rpath `@loader_path`.

Each package can also have its own prefix. Then list the `lib/pkgconfig` directory of each one in
`PKG_CONFIG_PATH`, and give the program an rpath for each `lib` directory. The tests cover this only
for Tree-sitter, which has no dependencies.

## Build Emacs

Unpack the packages that Emacs uses, and give their directory to the `configure` script of Emacs:

```bash
./configure PKG_CONFIG_LIBDIR=/path/to/prefix/lib/pkgconfig \
  CPPFLAGS=-I/path/to/prefix/include \
  LDFLAGS="-L/path/to/prefix/lib -Wl,-rpath,/path/to/prefix/lib"
```

**`CPPFLAGS` and `LDFLAGS` are necessary.** The `configure` script of Emacs finds some packages with
`pkg-config`, but not libgccjit, GMP, zlib, JPEG, TIFF, GIF, and SQLite. Without these flags it does
not find most of them, and it can take the zlib and the SQLite of the macOS SDK. That SQLite cannot
load extensions.

**Choose the right Tree-sitter.** Emacs 29 and 30 use a function that Tree-sitter 0.26 removed:

| Emacs        | Package            |
| ------------ | ------------------ |
| 29 and 30    | tree-sitter 0.25.x |
| 31 and later | tree-sitter 0.27.x |

Emacs 31 and later also accept 0.25, but 0.27 is the newer one.

**Keep other package managers out.** An Emacs that uses a library of Homebrew does not work on a Mac
without it.

- `PKG_CONFIG_LIBDIR` replaces the default directories of `pkg-config`. `PKG_CONFIG_PATH` only adds one.
  With that, the `pkg-config` of Homebrew also finds the packages of Homebrew, and Emacs uses them for
  what is not in the prefix.
- If `configure` finds `brew` or `port` in `PATH`, it also looks for the libgccjit of Homebrew or
  MacPorts. Use a `PATH` without them if one of these has libgccjit.

At the end, `configure` prints which libraries Emacs uses. After the build, `otool -L` shows which
files the program loads.

These packages need more attention:

- [libgccjit](packages.md#libgccjit) needs the developer tools of Apple on every Mac that compiles
  Emacs Lisp natively.
- [GnuTLS](packages.md#gnutls) does not read certificates from the keychain.
- [D-Bus](packages.md#d-bus) needs a bus from somewhere else, and its address.
- The [image libraries](packages.md#image-libraries) are not used for most formats by default.

## Put the libraries into an application

1. Copy the files with the ABI name, such as `lib/libz.1.dylib`, into a directory of the application,
   such as `Contents/Frameworks`. The names for the linker, such as `libz.dylib`, are links to them,
   and the application does not need them. Keep all libraries in the same directory, so that they find
   each other.
2. Give the program an rpath to that directory, such as `@executable_path/../Frameworks` for a program
   in `Contents/MacOS`.
3. If you use libgccjit, also copy its
   [support files](packages.md#libgccjit-in-an-application).
4. Copy the licenses from `share/licenses`.
5. Sign the libraries, and then the application. The archives have only ad hoc signatures, without an
   identity. If something changes a library, such as `install_name_tool`, sign it again.

## Combine releases

The recipes on `main` are a tested set: CI tests the newest recipe of each package together with all
others. If you update only some packages, check that the set still fits together. The manifests have all
that you need for that, and [the rules](design.md#check-a-set-of-releases) are short enough for a
script.

## The manifest

`manifest.json` has the field `schemaVersion`, which goes up with every incompatible change of the
format. [`src/manifest.ts`](../src/manifest.ts) defines all fields. For the package it has the source,
the patches, and the licenses. For each platform it has:

- the digest of the archive, and the deployment target, which is the oldest macOS that it runs on
- the compiler, the versions of Xcode and the SDK, the other tools, and the flags. Paths of the build
  machine appear as `<work>` and `<sdk>`
- each library with its install name, versions, and exported symbols
- the static libraries that the package reads at run time, which only libgccjit has
- each dependency, with the digest of its archive, and what the package uses from it
