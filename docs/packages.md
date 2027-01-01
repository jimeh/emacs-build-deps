# Packages

This document has what is special about each package: what it needs, what it does differently from other
builds of the library, and what is left out. The [README](../README.md#packages) lists the libraries
that Emacs uses, and [Use the archives](usage.md) explains how to unpack and link them.

Not every package has its own section. The tables at the end have what else can matter to a user: the
[absolute paths](#absolute-paths-in-the-libraries) in the libraries, and
[what is left out](#what-is-left-out).

## Libraries that other packages need

Emacs only uses two of these itself, glib and gdk-pixbuf, and only together with librsvg. Like all packages, they support macOS 12 or newer, on arm64 and x86_64.

| Package                                                        | Version | Needed by                                   | Needs                                   |
| -------------------------------------------------------------- | ------- | ------------------------------------------- | --------------------------------------- |
| [cairo](https://cairographics.org)                             | 1.18.6  | librsvg, pango                              | glib, libpng, pixman, zlib              |
| [dav1d](https://code.videolan.org/videolan/dav1d)              | 1.6.0   | librsvg                                     |                                         |
| [fribidi](https://github.com/fribidi/fribidi)                  | 1.0.18  | pango                                       |                                         |
| [gdk-pixbuf](https://gitlab.gnome.org/GNOME/gdk-pixbuf)        | 2.44.8  | librsvg                                     | glib, libjpeg-turbo, libpng             |
| [glib](https://gitlab.gnome.org/GNOME/glib)                    | 2.90.3  | cairo, gdk-pixbuf, harfbuzz, librsvg, pango | pcre2, zlib                             |
| [graphite2](https://graphite.sil.org)                          | 1.3.15  | harfbuzz                                    |                                         |
| [harfbuzz](https://harfbuzz.github.io)                         | 15.2.0  | pango                                       | glib, graphite2                         |
| [lerc](https://github.com/Esri/lerc)                           | 4.3.1   | libtiff                                     |                                         |
| [libdatrie](https://github.com/tlwg/libdatrie)                 | 0.2.14  | libthai                                     |                                         |
| [libdeflate](https://github.com/ebiggers/libdeflate)           | 1.27    | libtiff                                     |                                         |
| [libidn2](https://www.gnu.org/software/libidn/)                | 2.3.8   | gnutls                                      | libunistring                            |
| [libtasn1](https://www.gnu.org/software/libtasn1/)             | 4.21.0  | gnutls                                      |                                         |
| [libthai](https://github.com/tlwg/libthai)                     | 0.1.30  | pango                                       | libdatrie                               |
| [libunistring](https://www.gnu.org/software/libunistring/)     | 1.5     | gnutls, libidn2                             |                                         |
| [mpc](https://www.multiprecision.org/mpc/)                     | 1.4.1   | libgccjit                                   | gmp, mpfr                               |
| [mpfr](https://www.mpfr.org)                                   | 4.2.2   | libgccjit, mpc                              | gmp                                     |
| [nettle](https://www.lysator.liu.se/~nisse/nettle/)            | 4.0     | gnutls                                      | gmp                                     |
| [p11-kit](https://p11-glue.github.io/p11-glue/p11-kit.html)    | 0.26.6  | gnutls                                      |                                         |
| [pango](https://gitlab.gnome.org/GNOME/pango)                  | 1.58.3  | librsvg                                     | cairo, fribidi, glib, harfbuzz, libthai |
| [pcre2](https://github.com/PCRE2Project/pcre2), only for UTF-8 | 10.50   | glib                                        |                                         |
| [pixman](https://www.pixman.org)                               | 0.46.4  | cairo                                       |                                         |
| [xz](https://tukaani.org/xz/), only liblzma                    | 5.8.5   | libtiff                                     |                                         |
| [zstd](https://facebook.github.io/zstd/)                       | 1.6.0   | libtiff                                     |                                         |

## Which features the packages have

[build-emacs-for-macos](https://github.com/jimeh/build-emacs-for-macos) used the libraries of Nix before
these packages existed. The packages have at least the optional features of those, except for what this
document names. So some have more than Emacs itself calls. Other optional features are off, because each
one costs another package or more code to keep up to date.

This does not bring back what a newer version removed. libxml2 no longer exports the functions
`xmlUCS*`, and zstd has no `ZSTD_copyCCtx` and `ZSTD_copyDCtx`. Emacs 29 to 32 call none of them.

Translations of messages are off. In the application of `build-emacs-for-macos`, the messages were in English
before too, because it had no translations.

## libgccjit

libgccjit is the part of GCC that compiles code for a running program. Emacs uses it for native
compilation. It is not only a library: it runs an assembler and a linker, and it needs files for them.
It has no `.pc` file.

### What it needs

- **The directory `lib/gccjit`.** It has three static libraries for compiled code. libgccjit looks for
  `gccjit` beside `libgccjit.0.dylib`, so keep them together. It can also be a link to the directory.
  Then the library works in any directory, without GCC and without `LIBRARY_PATH`.
- **The developer tools of Apple**, on every computer that compiles code with it: Xcode, or the Command
  Line Tools, which `xcode-select --install` installs. libgccjit uses these parts:
  - `as` and `ld`, which it finds through `PATH`. The ones in `/usr/bin` run those of the tools that
    `xcode-select` or `DEVELOPER_DIR` chose.
  - the SDK of macOS. It asks `/usr/bin/xcrun` for the path, unless `SDKROOT` has it.

Code that is already compiled needs none of this.

### Which macOS compiled code needs

By default, compiled code only runs on the major version of macOS that compiled it, or a newer one. For
example, that is 27.0 on every macOS 27. Set `MACOSX_DEPLOYMENT_TARGET` for an older one.

GCC must know how the version of the kernel translates to that, so a later major version of macOS can need
an update of GCC. Two patches have the fix for macOS 27.

### libgccjit in an application

Put the directory `gccjit` into the resources, and a relative link to it beside the libraries:

```text
Contents/Frameworks/libgccjit.0.dylib
Contents/Frameworks/gccjit -> ../Resources/gccjit
Contents/Resources/gccjit/*.a
```

libgccjit finds its files through the link. They are resources, so the signature of the application covers
them, and `codesign` finds a changed file. Only the libraries need signatures of their own. Sign them first,
and then the application.

Do not put the directory itself into `Contents/Frameworks`. `codesign` treats every file there as code, so
each static library would need its own signature. It is not a Mach-O file, so `codesign` stores that signature
in extended attributes. Some archives do not keep these, such as those of `zip -X`, and then the signature of
the application is not valid any more.

### Limits of libgccjit

- The linker signs compiled code only ad hoc. A program with the hardened runtime may refuse to load it,
  unless it has the entitlement that disables library validation.
- A thread-local variable, from `gcc_jit_lvalue_set_tls_model`, makes GCC 16.2 crash, and the whole program
  with it. This is a defect of GCC: libgccjit does not declare a function that GCC needs for them on macOS. To
  avoid it, call `gcc_jit_context_get_builtin_function` with `__builtin___emutls_get_address` before the
  context is compiled. If the variable is exported, also give it an initial value, even if that is zero.
  Nothing avoids the crash for an imported thread-local variable, so do not use one.
- Compiled libraries have no usable debug information. `GCC_JIT_BOOL_OPTION_DEBUGINFO` works, but the
  information stays in a temporary object file, which GCC deletes. The driver option `-g` fails with
  `ld: unknown options: -idsym -dsym`, because the package does not have the program `collect2` of GCC, which
  would handle these options.
- GCC runs inside of the program that uses it, and does not restore what it changes there. It installs its own
  handlers for `SIGINT`, `SIGHUP`, `SIGTERM`, and `SIGPIPE`, unless the program ignores them, and it sets
  `SIGCHLD` to the default.
- If another signal interrupts GCC while it waits for the assembler or the linker, it does not wait again, and
  ends the whole program. A handler with the flag `SA_RESTART` avoids this.

### How libgccjit is built

- The source is the release of GCC with four patches. The largest one adds Apple silicon, which no release of
  GCC supports. It comes from the maintainer of GCC for macOS.
- Only the compiler for libgccjit is built, once, with Clang and the C++ library of macOS. The usual way builds
  GCC three times, and then needs its own C++ library.
- The build pretends to run on macOS 12. Otherwise the defaults of GCC would come from the system of the build
  machine.
- The tests of GCC need DejaGnu, which macOS does not have. Instead, the build compiles and runs an example from
  the documents of GCC. `test/consumer` does more: it moves the libraries, compiles in memory and to a file, and
  loads that file in another process.

GCC looks for its files in the directory that it was configured for, and that does not exist on another
computer. A patch lets the library find out where it is itself, and pass the directory `gccjit` beside it to the
linker. That directory has these files:

| File            | Content                                                 |
| --------------- | ------------------------------------------------------- |
| `libgcc.a`      | Functions for what the processor has no instruction for |
| `libemutls_w.a` | Functions for thread-local variables                    |
| `libheapt_w.a`  | Functions for pointers to nested functions              |

GCC always passes all three to the linker, so it cannot link a library if one is missing. The name of the
directory has no dot, because `codesign` rejects such directories in an application.

The library still contains the directory from the configuration, and searches it. That is `/var/empty`. Every
Mac has it, it is empty, and only root can write to it, so nobody can leave files there for GCC to find.

The same patch makes libgccjit ask `/usr/bin/xcrun` for the SDK, as the compilers in `/usr/bin` do. In
`/usr/bin`, the assembler and the linker are wrappers for the same developer tools that `xcrun` uses.

## Tree-sitter

There are two versions, because Emacs 29 and 30 use a function that Tree-sitter 0.26 removed.
[Build Emacs](usage.md#build-emacs) says which one to use. Their files have the same names, so use only one of
them in a prefix.

The build does not run the tests of Tree-sitter, because they need Rust and downloads. `test/consumer` runs a
query with both versions.

## GnuTLS

### Certificates

`gnutls_certificate_set_x509_system_trust` uses the certificates in `/etc/ssl/cert.pem`, which is a part of
macOS, and those that a module of p11-kit marks as trusted.

It does not read the keychain, so it does not know a certificate that you or your company added there. In Emacs,
add a file with such a certificate to `gnutls-trustfiles`.

By default, GnuTLS for macOS would read the keychain instead. It adds every certificate that has a trust setting,
and does not look at the setting. So it would also trust a certificate that the user marked as never to be
trusted. That is why it is off.

The library of Nix found no certificates on a Mac without Nix, unless `NIX_SSL_CERT_FILE` named a file. Only Nix
has that variable, and this library ignores it.

### Modules for smart cards

A module for a smart card can be used. Name it with its absolute path in the configuration of p11-kit. An
application with the hardened runtime needs the entitlement
`com.apple.security.cs.disable-library-validation` to load it.

p11-kit uses the libffi of macOS. It has all functions that p11-kit needs since macOS 10.15. p11-kit first uses 64
functions that are compiled into it, and libffi only for more modules at the same time. libffi creates functions at
run time, but this needs no entitlement. `test/consumer` checks both with the hardened runtime.

## D-Bus

The package has only libdbus, which connects to a bus. It has no bus, and no programs. The bus of Homebrew works.

Emacs only uses the session bus if `DBUS_SESSION_BUS_ADDRESS` is set. This value finds the bus that
`brew services start dbus` starts:

```bash
export DBUS_SESSION_BUS_ADDRESS=launchd:env=DBUS_LAUNCHD_SESSION_BUS_SOCKET
```

An Emacs that starts from the Finder or the Dock does not see the variables of a shell. For that one, run this
before it starts, once after each login:

```bash
launchctl setenv DBUS_SESSION_BUS_ADDRESS launchd:env=DBUS_LAUNCHD_SESSION_BUS_SOCKET
```

More about the addresses:

- `DBUS_SESSION_BUS_ADDRESS` and `DBUS_SYSTEM_BUS_ADDRESS` work as everywhere.
- Without the first one, libdbus asks launchd for the socket of the session bus. It runs `launchctl` from `PATH`
  for that, and also does so when a program only wants the system bus. The variable in launchd is
  `DBUS_LAUNCHD_SESSION_BUS_SOCKET`, which the service of Homebrew's D-Bus sets.
- The address `autolaunch:` is an error. It only starts a bus through X11, which is off.
- The system bus of Homebrew has its socket in the directory of Homebrew, so it needs `DBUS_SYSTEM_BUS_ADDRESS`.

Only the Meson build of D-Bus supports launchd, so the recipe uses Meson and Ninja.
[`tools.ts`](../src/build/macos/tools.ts) has the last version of Meson that works with the Python of Xcode.

## Image libraries

By default, Emacs for macOS decodes images with the system before it uses these libraries. The option
`--with-native-image-api` is on, and Emacs 29 to 32 then decode JPEG, PNG, GIF, and TIFF that way. So
libjpeg-turbo, libpng, libtiff, and giflib only do this work in an Emacs that was configured with
`--without-native-image-api`.

- libpng has the patch of the project libpng-apng for animated PNG files.
- libtiff uses xz, zstd, lerc, and libwebp for more kinds of compression, and libdeflate for speed.
- `libwebpdemux.pc` also names libwebp. Emacs 29 and 30 ask only for the first one, and use both.

## librsvg

librsvg draws SVG images. Emacs gets a finished picture from it, so no format of an image depends on what else
is installed.

- **Fonts** come from macOS, through CoreText. There is no fontconfig and no FreeType. So nothing has to fill a
  cache of fonts at the first start, and the configuration files of fontconfig have no effect. The librsvg of Nix
  has these libraries, but also draws with CoreText, so text looks the same.
- **Emoji** have no colors. librsvg draws the outline of every letter, and fills it. This is the same in every
  build of librsvg.
- **Pictures inside of an SVG** can be PNG, JPEG, GIF, WebP, and AVIF. librsvg decodes them itself, in Rust, and
  uses dav1d for AVIF. It does not need the other image libraries for that.
- **Pictures in other files** only work if they are in the directory of the SVG, or below it. This is a rule of
  librsvg. The program has to tell librsvg where the SVG is, which Emacs does for a file.

### How librsvg is built

librsvg is a library in Rust. The build downloads the compiler from the Rust project, and every crate that
`Cargo.lock` in the source lists. It compares them with the checksums in that file before the sandbox starts.

Parts of these crates and of the standard library of Rust are in `librsvg-2.2.dylib`. Their licenses are in
`share/licenses/librsvg`: `RUST-CRATES.txt` names each crate, with the address of its source, and
`RUST-STANDARD-LIBRARY.html` is the document of the Rust project.

### The libraries below librsvg

- **glib** can load modules, for example for TLS and for settings. The package has none. It looks for them in the
  directory `gio/modules` beside `libgio-2.0.0.dylib`. If there is none, it looks in `/var/empty/gio/modules`,
  which nobody can write to. `GIO_MODULE_DIR` and `GIO_EXTRA_MODULES` still work.
- **glib** expects the system bus of D-Bus at `/run/dbus/system_bus_socket`, which macOS does not have.
  `DBUS_SYSTEM_BUS_ADDRESS` can name another one. Emacs uses libdbus for D-Bus, and not glib.
- **gdk-pixbuf** has PNG and JPEG in the library, and no files for other formats. `GDK_PIXBUF_MODULE_FILE` still
  works. Emacs uses this library only for the finished picture.
- **libthai** has its dictionary in the library. In other builds it is a file below the prefix. `LIBTHAI_DICTDIR`
  still works.

## SQLite

SQLite can load extensions, which the one of macOS cannot. That is the reason for the package.

Some settings are not the usual ones, but the same as in Nix:

- It overwrites deleted data with zeros.
- It accepts more variables and deeper expressions.
- Its syntax for queries of FTS3 and FTS4 is the one with parentheses, as in the SQLite of macOS.

## libxml2

- It uses the iconv of macOS for all encodings that it does not know itself.
- It looks for the default catalog in `/etc/xml/catalog`, which macOS does not have. `XML_CATALOG_FILES` can name
  others.

## Jansson

Only Emacs 27 to 29 use Jansson, to read and write JSON. Emacs 30 and later have their own code for that.

Since version 2.15.1, Jansson does not write JSON that is nested more than 2048 levels deep, where the innermost value
is a level too. Older versions already refused to read that, and `json-parse-string` and `json-parse-buffer` then stop
with the error `json-parse-error`. When Emacs writes JSON, it usually stops earlier, with the error
`json-object-too-deep`, because `max-lisp-eval-depth` is 800 or 1600 by default. With a limit above 2047,
`json-serialize` and `json-insert` can stop with the error `json-out-of-memory` instead.

## libunistring and libidn2

Both use the iconv of macOS. Since macOS 14.4, it replaces a character that the other encoding does not have with a
similar one, and reports no error. For example, it converts `ł` to `l` for ISO 8859-1. It still reports an error for
a character without a similar one, such as `€`. GnuTLS and Emacs do not use these functions.

The configure scripts call that iconv broken, and would then build libraries that convert nothing. So the recipes set
the result of this check, which also makes it independent of the build machine.

Eight tests of libunistring convert `ł` and expect an error. A patch replaces it with `ˇ`, which has no similar
character, so the tests still check how the library handles such an error.

## Absolute paths in the libraries

These libraries look for configuration, certificates, sockets, and similar files outside of the prefix, because
nobody knows the prefix when the library is built. The table leaves out programs of macOS, its devices
such as `/dev/urandom`, and directories for temporary files.

| Package                 | Path                                                | Use                                                            |
| ----------------------- | --------------------------------------------------- | -------------------------------------------------------------- |
| libgccjit               | `/var/empty`                                        | Files of GCC, so there are none                                |
| libxml2                 | `/etc/xml/catalog`                                  | The default catalog                                            |
| gnutls                  | `/etc/ssl/cert.pem`                                 | The certificates that it trusts                                |
| gnutls                  | `/etc/gnutls/config`, `/etc/gnutls/pkcs11.conf`     | Configuration of the administrator                             |
| p11-kit                 | `/etc/pkcs11`, and `~/.config/pkcs11`               | Configuration of the administrator and of the user             |
| p11-kit                 | `/var/empty`                                        | Configuration and modules of other packages, so there are none |
| p11-kit                 | `/run`, `/var/run`                                  | Sockets of its server, which the package does not have         |
| dbus                    | `/var/run/dbus/system_bus_socket`                   | The system bus. This is the path in the specification          |
| dbus                    | `/var/lib/dbus/machine-id`, `/etc/machine-id`       | The ID of the machine, if there is one                         |
| dbus                    | `/tmp`                                              | Sockets of servers                                             |
| glib                    | `/etc/xdg`, `/usr/local/share`, `/usr/share`        | The default directories of the XDG specification               |
| glib                    | `/etc/glib-2.0/settings`                            | Settings of the administrator                                  |
| glib                    | `/usr/share/zoneinfo`, `/etc/localtime`, and others | Time zones                                                     |
| glib                    | `/etc/machine-id`, `/var/lib/dbus/machine-id`       | The ID of the machine, if there is one                         |
| glib                    | `/run/dbus/system_bus_socket`                       | The system bus of D-Bus                                        |
| glib                    | `/.flatpak-info`, `/usr/bin/snapctl`                | To find out if it runs in a container of Linux                 |
| glib                    | `/etc/fstab`, `/etc/resolv.conf`                    | Mounted disks, and changes of the name servers                 |
| glib                    | `/usr/share/locale/locale.alias`                    | Other names of languages                                       |
| glib                    | `/proc`                                             | Processes. macOS does not have it                              |
| glib, gdk-pixbuf, pango | `/var/empty`                                        | Modules and configuration of the prefix, so there are none     |

## What is left out

Except for `fts3_tokenizer`, the libraries of Nix that `build-emacs-for-macos` used did not have these either, or its
application did not contain them, or Emacs does not need them.

| Package       | What is left out                                            | What a user of Emacs loses                                     |
| ------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| sqlite        | `fts3_tokenizer` with values in the text of the SQL         | Only this form, which SQLite calls unsafe. Bound values work   |
| sqlite        | STAT4, ICU, and `LIMIT` for `UPDATE` and `DELETE`           | SQL that uses these                                            |
| libtiff       | JBIG                                                        | TIFF files with this kind of compression, mostly from fax      |
| libjpeg-turbo | The TurboJPEG API                                           | Nothing. Emacs uses the API of libjpeg                         |
| libwebp       | libwebpmux, which writes animations, and libwebpdecoder     | Nothing. Emacs only reads WebP                                 |
| lcms2         | The plugins with the GPL license                            | Some speed                                                     |
| libxml2       | Compressed files, and ICU                                   | Encodings that only ICU knows. Emacs passes the text itself    |
| gnutls        | Brotli and Zstandard for certificates                       | Nothing. A server then sends them with zlib, or not compressed |
| gnutls        | DANE, TPM, and the C++ library                              | Nothing. Emacs does not use them                               |
| p11-kit       | The trust module, the server, and the programs              | Nothing. That application did not have them                    |
| dbus          | The bus, its programs, and the start through X11            | Nothing. The bus always came from another package              |
| librsvg       | `rsvg-convert`, and the plugin for gdk-pixbuf               | Nothing                                                        |
| glib          | Translations, the programs, libgirepository, and libgthread | Nothing                                                        |
| gdk-pixbuf    | All formats except for PNG and JPEG                         | Nothing. Only librsvg uses it, for finished pictures           |
| cairo         | FreeType, fontconfig, X11, and the script interpreter       | Nothing. It draws with the fonts of macOS                      |
| pango         | FreeType, fontconfig, X11, and the programs                 | The configuration files of fontconfig                          |
| harfbuzz      | FreeType, ICU, and the libraries for subsets and drawing    | Nothing. Pango does not use them                               |
| pcre2         | The libraries for UTF-16 and UTF-32                         | Nothing. GLib does not use them                                |
