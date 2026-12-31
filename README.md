# emacs-build-deps

This repository builds the libraries that a self-contained Emacs for macOS needs,
and publishes them as archives that work in any directory. Everything is built from
the original source, without Homebrew or Nix.

| Package                                             | Version | Platforms                           |
| --------------------------------------------------- | ------- | ----------------------------------- |
| [libpng](http://www.libpng.org/pub/png/libpng.html) | 1.6.59  | macOS 12 or newer, arm64 and x86_64 |
| [zlib](https://zlib.net)                            | 1.4     | macOS 12 or newer, arm64 and x86_64 |

There is no release yet.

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
tar -xf libpng-1.6.59-r1-macos-arm64.tar.xz -C /path/to/prefix

export PKG_CONFIG_PATH=/path/to/prefix/lib/pkgconfig
cc -o program program.c $(pkg-config --cflags --libs libpng) \
  -Wl,-rpath,/path/to/prefix/lib
```

A package needs the packages in the `dependencies` of its manifest.
[docs/design.md](docs/design.md#use-a-package) has the details, and the rules for
combining releases.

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
