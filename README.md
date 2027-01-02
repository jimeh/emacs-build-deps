<div align="center">

# emacs-build-deps

**Relocatable macOS libraries for self-contained Emacs builds.**

[![CI](https://img.shields.io/github/actions/workflow/status/jimeh/emacs-build-deps/ci.yml?branch=main&logo=github&label=CI)](https://github.com/jimeh/emacs-build-deps/actions/workflows/ci.yml?query=branch%3Amain)
[![macOS 12 or newer](https://img.shields.io/badge/macOS-12%2B-007d9c?logo=apple)](#packages)
[![Architectures: arm64 and x86_64](https://img.shields.io/badge/arch-arm64_%7C_x86__64-007d9c)](#packages)
[![License of the recipes](https://img.shields.io/github/license/jimeh/emacs-build-deps?label=Recipes)](#license)

</div>

An Emacs application that works on every Mac has to carry its libraries inside. This
repository builds these libraries from their original source, and publishes them as archives:

- They work in any directory, so you can copy them into an application.
- They run on macOS 12 or newer, on Apple silicon and Intel.
- They load nothing from Homebrew, Nix, or MacPorts, and need none of them.
- Each archive has shared libraries, headers, and licenses, and `.pc` files for `pkg-config` if
  the library has them. There are no programs and no static libraries to link with.

[build-emacs-for-macos](https://github.com/jimeh/build-emacs-for-macos) builds Emacs with them.
Nothing in the archives is specific to Emacs, so other applications can use them too.

## Packages

These are the libraries that Emacs itself uses. All of them support macOS 12 or newer, on arm64
and x86_64.

| Package                                                   | Version            | What Emacs uses it for  | Also unpack                                                                                                                                  |
| --------------------------------------------------------- | ------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [libgccjit](https://gcc.gnu.org/onlinedocs/jit/)          | 16.2.0             | Native compilation      | gmp, mpc, mpfr, zlib                                                                                                                         |
| [tree-sitter](https://tree-sitter.github.io/tree-sitter/) | 0.25.10 and 0.27.3 | Tree-sitter modes       |                                                                                                                                              |
| [gnutls](https://www.gnutls.org)                          | 3.8.14             | TLS connections         | gmp, libidn2, libtasn1, libunistring, nettle, p11-kit, zlib                                                                                  |
| [dbus](https://www.freedesktop.org/wiki/Software/dbus/)   | 1.16.6             | D-Bus. Only libdbus     |                                                                                                                                              |
| [sqlite](https://www.sqlite.org)                          | 3.55.0             | SQLite, with extensions |                                                                                                                                              |
| [libxml2](https://gitlab.gnome.org/GNOME/libxml2)         | 2.15.4             | HTML and XML            |                                                                                                                                              |
| [jansson](https://github.com/akheron/jansson)             | 2.15.1             | JSON, in Emacs 27 to 29 |                                                                                                                                              |
| [zlib](https://zlib.net)                                  | 1.4                | Decompression           |                                                                                                                                              |
| [gmp](https://gmplib.org)                                 | 6.3.0              | Large integers          |                                                                                                                                              |
| [lcms2](https://www.littlecms.com)                        | 2.20               | Color calculations      |                                                                                                                                              |
| [libwebp](https://developers.google.com/speed/webp)       | 1.6.0              | WebP images             |                                                                                                                                              |
| [librsvg](https://gitlab.gnome.org/GNOME/librsvg)         | 2.62.4             | SVG images              | cairo, dav1d, fribidi, gdk-pixbuf, glib, graphite2, harfbuzz, libdatrie, libjpeg-turbo, libpng, libthai, libxml2, pango, pcre2, pixman, zlib |
| [libpng](http://www.libpng.org/pub/png/libpng.html)       | 1.6.59             | PNG images \*           | zlib                                                                                                                                         |
| [libjpeg-turbo](https://libjpeg-turbo.org)                | 3.2.2              | JPEG images \*          |                                                                                                                                              |
| [giflib](https://giflib.sourceforge.net)                  | 6.1.3              | GIF images \*           |                                                                                                                                              |
| [libtiff](https://libtiff.gitlab.io/libtiff/)             | 4.7.2              | TIFF images \*          | lerc, libdeflate, libjpeg-turbo, libwebp, xz, zlib, zstd                                                                                     |

\* By default, Emacs decodes these images with macOS instead.
[Image libraries](docs/packages.md#image-libraries) has the option that changes this.

The other packages are here only because one of these needs them.
[docs/packages.md](docs/packages.md) lists them, and has the details of each package, such as what
is left out. An Emacs feature whose library is in neither list needs that library from somewhere
else.

## Quick start

Every version of a package has its own
[release](https://github.com/jimeh/emacs-build-deps/releases), with a tag such as `zlib-1.4-r1`.
The last number is the revision of our recipe. Take the highest one for the version. A version that is
new in the tables can be missing for a while, because we publish it after the change is merged.

This downloads packages for your Mac, compares them with their checksums, and unpacks them into
one directory. List the tag of every package that you need, with the ones that those need:

```bash
releases=https://github.com/jimeh/emacs-build-deps/releases/download
prefix="$PWD/prefix"
mkdir -p "$prefix"

for tag in zlib-1.4-r1 libpng-1.6.59-r2; do
  archive="$tag-macos-$(uname -m).tar.xz"
  curl -fsSLO "$releases/$tag/$archive"
  curl -fsSL "$releases/$tag/SHA256SUMS" | shasum -a 256 --check --ignore-missing &&
    tar -xf "$archive" -C "$prefix"
done
```

Then compile a program with them. You need a compiler and `pkg-config`, which macOS does not
include, and nothing of this repository:

```bash
export PKG_CONFIG_PATH="$prefix/lib/pkgconfig"
cc -o program program.c $(pkg-config --cflags --libs libpng) -Wl,-rpath,"$prefix/lib"
```

To build Emacs, first unpack the packages that it uses in the same way. It needs at least gnutls, with
all that the table names for it. Then give the directory to its `configure` script:

```bash
./configure PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig" \
  CPPFLAGS="-I$prefix/include" \
  LDFLAGS="-L$prefix/lib -Wl,-rpath,$prefix/lib"
```

[docs/usage.md](docs/usage.md) explains what to look out for when you
[build Emacs](docs/usage.md#build-emacs), and how to
[put the libraries into an application](docs/usage.md#put-the-libraries-into-an-application).

## Why you can trust the archives

- **Built from source.** The recipe of each package pins the checksum of the original source
  archive. The release has a copy of that archive, and of our patches if there are any.
- **Built in isolation.** A build cannot read Homebrew, Nix, or MacPorts, and it cannot contact
  other computers. [Checks at the end](docs/design.md#checks-before-a-package-is-accepted) reject a
  library that loads something undeclared, or that needs a newer macOS than it says.
- **Published from public code.** GitHub Actions builds and publishes every release from `main`.
  Each archive has an attestation, which proves that it came from this repository:

  ```bash
  gh attestation verify zlib-1.4-r1-macos-arm64.tar.xz --repo jimeh/emacs-build-deps
  ```

- **Never changed.** The releases are immutable, so nobody can replace their files, including us. You
  can pin a tag and a checksum.
- **Described.** `manifest.json` in each release has the compiler, its flags, the dependencies, and
  the symbols of each library.

There are limits. CI runs the archives on macOS 15 and 27, and on Intel only on macOS 15. For macOS 12
to 14 there are only static checks. The isolation protects from accidents, and is not made to stop
malicious code in the source of a library. Two builds of the same source do not give the same bytes, so
you cannot reproduce an archive exactly. [Design](docs/design.md#what-is-not-tested) has the list of
what is not tested.

## Documentation

| Document                          | For                                                                  |
| --------------------------------- | -------------------------------------------------------------------- |
| [Use the archives](docs/usage.md) | Verify them, build with them, and put them into an application       |
| [Packages](docs/packages.md)      | The features, requirements, and limits of each package               |
| [Design](docs/design.md)          | How builds work, what is checked, and how to check a set of releases |
| [Packaging](docs/packaging.md)    | Add or update a package                                              |
| [Releases](docs/releasing.md)     | Publish packages, and repair a failed release                        |

## Development

You need a Mac with Xcode, and [Mise](https://mise.jdx.dev).

```bash
mise run setup       # install the tools and the Git hooks
mise run check       # run the linters, format checks, type checks, and unit tests
mise run build       # build all packages for this Mac
mise run build zlib  # build one package, and what it depends on
mise run test        # use the archives of the last build
```

A build downloads the packages that are published, and builds only the others. It asks GitHub
which ones are published. Set `GH_TOKEN` if GitHub rejects this because of its rate limit.

Two packages are built at the same time if they do not need each other. `BUILD_PACKAGES` changes that
number. `BUILD_JOBS` limits how many processors they use together, and the default is all of them. Each
package gets an equal part, so set `BUILD_PACKAGES=1` to build a single large package faster.

The test needs the archives of all packages, so run `mise run build` without names directly before
it.

## License

The recipes and the code of this repository have the [MIT license](LICENSE). Each package keeps
the license of its own project, and its archive has the text in `share/licenses/<name>/`.
