# emacs-build-deps

This repository builds the libraries that a self-contained Emacs for macOS needs,
and publishes them as archives that work in any directory. Everything is built from
the original source, without Homebrew or Nix.

| Package                                                               | Version            | Platforms                           |
| --------------------------------------------------------------------- | ------------------ | ----------------------------------- |
| [dbus](https://www.freedesktop.org/wiki/Software/dbus/), only libdbus | 1.16.6             | macOS 12 or newer, arm64 and x86_64 |
| [giflib](https://giflib.sourceforge.net)                              | 6.1.3              | macOS 12 or newer, arm64 and x86_64 |
| [gmp](https://gmplib.org)                                             | 6.3.0              | macOS 12 or newer, arm64 and x86_64 |
| [gnutls](https://www.gnutls.org)                                      | 3.8.14             | macOS 12 or newer, arm64 and x86_64 |
| [lcms2](https://www.littlecms.com)                                    | 2.20               | macOS 12 or newer, arm64 and x86_64 |
| [lerc](https://github.com/Esri/lerc)                                  | 4.3.1              | macOS 12 or newer, arm64 and x86_64 |
| [libdeflate](https://github.com/ebiggers/libdeflate)                  | 1.27               | macOS 12 or newer, arm64 and x86_64 |
| [libgccjit](https://gcc.gnu.org/onlinedocs/jit/)                      | 16.2.0             | macOS 12 or newer, arm64 and x86_64 |
| [libidn2](https://www.gnu.org/software/libidn/)                       | 2.3.8              | macOS 12 or newer, arm64 and x86_64 |
| [libjpeg-turbo](https://libjpeg-turbo.org)                            | 3.2.2              | macOS 12 or newer, arm64 and x86_64 |
| [libpng](http://www.libpng.org/pub/png/libpng.html)                   | 1.6.59             | macOS 12 or newer, arm64 and x86_64 |
| [libtasn1](https://www.gnu.org/software/libtasn1/)                    | 4.21.0             | macOS 12 or newer, arm64 and x86_64 |
| [libtiff](https://libtiff.gitlab.io/libtiff/)                         | 4.7.2              | macOS 12 or newer, arm64 and x86_64 |
| [libunistring](https://www.gnu.org/software/libunistring/)            | 1.5                | macOS 12 or newer, arm64 and x86_64 |
| [libwebp](https://developers.google.com/speed/webp)                   | 1.6.0              | macOS 12 or newer, arm64 and x86_64 |
| [libxml2](https://gitlab.gnome.org/GNOME/libxml2)                     | 2.15.4             | macOS 12 or newer, arm64 and x86_64 |
| [mpc](https://www.multiprecision.org/mpc/)                            | 1.4.1              | macOS 12 or newer, arm64 and x86_64 |
| [mpfr](https://www.mpfr.org)                                          | 4.2.2              | macOS 12 or newer, arm64 and x86_64 |
| [nettle](https://www.lysator.liu.se/~nisse/nettle/)                   | 4.0                | macOS 12 or newer, arm64 and x86_64 |
| [p11-kit](https://p11-glue.github.io/p11-glue/p11-kit.html)           | 0.26.6             | macOS 12 or newer, arm64 and x86_64 |
| [sqlite](https://www.sqlite.org)                                      | 3.55.0             | macOS 12 or newer, arm64 and x86_64 |
| [tree-sitter](https://tree-sitter.github.io/tree-sitter/)             | 0.25.10 and 0.27.3 | macOS 12 or newer, arm64 and x86_64 |
| [xz](https://tukaani.org/xz/), only liblzma                           | 5.8.5              | macOS 12 or newer, arm64 and x86_64 |
| [zlib](https://zlib.net)                                              | 1.4                | macOS 12 or newer, arm64 and x86_64 |
| [zstd](https://facebook.github.io/zstd/)                              | 1.6.0              | macOS 12 or newer, arm64 and x86_64 |

The [releases](https://github.com/jimeh/emacs-build-deps/releases) show which of these are
published.

## Use the archives

Each package version has its own release, with a tag such as `zlib-1.4-r1`. The last
number is the revision of our recipe. A release never changes after it is published.
It has these files:

- one archive for each platform, such as `zlib-1.4-r1-macos-arm64.tar.xz`
- the source archive that the package was built from, and our patches if there are
  any
- `manifest.json`, which describes the archives, and what they were built with
- `SHA256SUMS`, with the checksums of all other files

Unpack the archives into one directory. Bun and the other tools of this repository are
not needed:

```bash
shasum -a 256 --check --ignore-missing SHA256SUMS
tar -xf zlib-1.4-r1-macos-arm64.tar.xz -C /path/to/prefix
tar -xf libpng-1.6.59-r2-macos-arm64.tar.xz -C /path/to/prefix

export PKG_CONFIG_PATH=/path/to/prefix/lib/pkgconfig
cc -o program program.c $(pkg-config --cflags --libs libpng) \
  -Wl,-rpath,/path/to/prefix/lib
```

A package needs the packages in the `dependencies` of its manifest.
[docs/design.md](docs/design.md#use-a-package) has the details, and the rules for
combining releases.

### Tree-sitter

Emacs 29 and 30 use a function that Tree-sitter 0.26 removed, so there are two versions. Emacs 31
and later also accept 0.25, but 0.27 is the newer one. Use only one of them in a prefix, because
their files have the same names.

| Emacs        | Package            |
| ------------ | ------------------ |
| 29 and 30    | tree-sitter 0.25.x |
| 31 and later | tree-sitter 0.27.x |

### Build Emacs with the archives

The `configure` script of Emacs finds some packages with `pkg-config`, but not libgccjit, GMP, zlib,
JPEG, TIFF, GIF, and SQLite. For these, it also needs the prefix in `CPPFLAGS` and `LDFLAGS`:

```bash
./configure PKG_CONFIG_PATH=/path/to/prefix/lib/pkgconfig \
  CPPFLAGS=-I/path/to/prefix/include \
  LDFLAGS="-L/path/to/prefix/lib -Wl,-rpath,/path/to/prefix/lib"
```

Without them it does not find most of these, and it can take the zlib and the SQLite of the macOS
SDK. That SQLite cannot load extensions.
[docs/design.md](docs/design.md#image-and-data-libraries) lists the features that the packages do
not have.

### GnuTLS and D-Bus

GnuTLS needs the packages gmp, libidn2, libtasn1, libunistring, nettle, p11-kit, and zlib. `pkg-config`
also reads the `.pc` files of most of them, so unpack all of them before you compile.

`gnutls_certificate_set_x509_system_trust` trusts the certificates in `/etc/ssl/cert.pem`, which is a
part of macOS. It does not read the keychain, so it does not know a certificate that you or your company
added there. In Emacs, add a file with such a certificate to `gnutls-trustfiles`.

libdbus connects to a bus, but the package has no bus. The one of Homebrew works. Emacs only uses the
session bus if `DBUS_SESSION_BUS_ADDRESS` is set. This value finds the bus that `brew services start dbus`
starts:

```bash
export DBUS_SESSION_BUS_ADDRESS=launchd:env=DBUS_LAUNCHD_SESSION_BUS_SOCKET
```

An Emacs that starts from the Finder or the Dock does not see the variables of a shell. For that one, run
this before it starts, once after each login:

```bash
launchctl setenv DBUS_SESSION_BUS_ADDRESS launchd:env=DBUS_LAUNCHD_SESSION_BUS_SOCKET
```

[docs/design.md](docs/design.md#tls-and-d-bus-libraries) has the details.

### libgccjit

libgccjit is the part of GCC that compiles code for a running program. Emacs uses it for
native compilation. It needs the packages gmp, mpc, mpfr, and zlib, and it has no `.pc` file:

```bash
cc -o program program.c -I/path/to/prefix/include -L/path/to/prefix/lib -lgccjit \
  -Wl,-rpath,/path/to/prefix/lib
```

The directory `lib/gccjit` has static libraries for compiled code. libgccjit looks for
`gccjit` beside `libgccjit.0.dylib`, so keep them together. It can also be a link to the
directory, which is the best way [in an application](docs/design.md#in-an-application).
Then the library works in any directory, without GCC and without `LIBRARY_PATH`.

Every computer that compiles code with it needs the developer tools of Apple: Xcode, or the
Command Line Tools, which `xcode-select --install` installs. libgccjit uses these parts:

- `as` and `ld`, which it finds through `PATH`. The ones in `/usr/bin` run those of the
  tools that `xcode-select` or `DEVELOPER_DIR` chose.
- the SDK of macOS. It asks `/usr/bin/xcrun` for the path, unless `SDKROOT` has it.

Code that is already compiled needs none of this. By default it only runs on the major
version of macOS that compiled it, or a newer one. Set `MACOSX_DEPLOYMENT_TARGET` for an
older one. [docs/design.md](docs/design.md#libgccjit) has more, such as its limits.

## Development

You need a Mac with Xcode, and [Mise](https://mise.jdx.dev).

```bash
mise run setup       # install the tools and the Git hooks
mise run check       # run the linters and the unit tests
mise run build       # build all packages for this Mac
mise run build zlib  # build one package, and what it depends on
mise run test        # use the archives of the last build
```

The test needs the archives of all packages, so run `mise run build` without names directly
before it.

A build asks GitHub which packages are published. Set `GH_TOKEN` if GitHub rejects this
because of its rate limit. `BUILD_JOBS` limits the processors.

- [docs/design.md](docs/design.md) explains how this works, and how to add a package.
- [docs/releasing.md](docs/releasing.md) explains how to publish.

## License

The recipes and the code of this repository have the [MIT license](LICENSE). Each package
keeps the license of its own project. Its archive has the text in
`share/licenses/<name>/`.
