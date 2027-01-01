#!/bin/bash
# Uses the archives as someone who downloaded them would: with a compiler and
# pkg-config, but without anything else of this repository. DIRECTORY has a
# directory for each release, as in dist.

set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "usage: $0 DIRECTORY" >&2
  exit 2
fi
releases="$(cd "$1" && pwd)"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
platform="macos-$(uname -m)"

work="$(mktemp -d)"
# The path of a socket can have at most 104 bytes, and the address of a bus cannot have all
# characters. So the sockets are not in the temporary directory of the user.
sockets="$(mktemp -d /tmp/ebd-XXXXXX)"
trap 'rm -rf "$work" "$sockets"' EXIT
# The dynamic linker prints real paths, and /var is a link.
work="$(cd "$work" && pwd -P)"
prefix="$work/prefix"
moved="$work/moved prefix"
mkdir "$prefix" "$work/home" "$work/tmp"

unset "${!DYLD_@}" PKG_CONFIG_PATH CPATH LIBRARY_PATH CFLAGS LDFLAGS
export PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig"

for release in "$releases"/*/; do
  (
    cd "$release"
    name="$(basename "$release")"
    echo "== $name"
    # The releases of Tree-sitter have files with the same names.
    target="$prefix"
    if [[ "$name" == tree-sitter-* ]]; then
      target="$work/$name"
      mkdir "$target"
    fi
    archive="$(awk -v end="-$platform.tar.xz" \
      'substr($2, length($2) - length(end) + 1) == end { print $2 }' SHA256SUMS)"
    # The source of a release that is already published is not here.
    shasum -a 256 --check --strict --ignore-missing SHA256SUMS
    tar -xf "$archive" -C "$target"
  )
done

# Compiles NAME.c with more arguments.
compile() {
  local name="$1"
  shift
  cc -arch "$(uname -m)" -Wall -Wextra -Werror -o "$work/$name" "$here/$name.c" "$@"
}

# Runs NAME with more arguments. libgccjit must find everything without help, so
# this only keeps the choice of the developer tools.
run() {
  local name="$1" log="$work/$1.log"
  shift
  if ! env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$work/home" TMPDIR="$work/tmp" \
    ${DEVELOPER_DIR:+"DEVELOPER_DIR=$DEVELOPER_DIR"} DYLD_PRINT_LIBRARIES=1 \
    "$work/$name" "$@" 2>"$log"; then
    cat "$log" >&2
    exit 1
  fi
}

# Compiles NAME.c with the package PACKAGE and more arguments. The program finds the
# libraries also after the move.
link() {
  local name="$1" package="$2" flags
  shift 2
  # shellcheck disable=SC2086 # There can be several packages, and pkg-config prints several arguments.
  flags="$(pkg-config --cflags --libs $package)"
  # shellcheck disable=SC2086
  compile "$name" "$@" $flags "-Wl,-rpath,$prefix/lib" "-Wl,-rpath,$moved/lib"
}

# Checks that the last run of NAME loaded LIBRARY from the prefix. macOS can load
# its own copy too, because some of its frameworks need one.
loaded() {
  local log="$work/$1.log" library="$2" paths
  # Only the lines that end with a path are about loading a file.
  paths="$(sed -n "s|^.* \(/.*/$library\)\$|\1|p" "$log")"
  if ! grep -Fxq "$prefix/lib/$library" <<<"$paths"; then
    echo "$1 did not load $library from $prefix/lib:" >&2
    cat "$log" >&2
    exit 1
  fi
  echo "$1 loaded $library from the new prefix"
}

link zlib zlib
run zlib
loaded zlib libz.1.dylib
link png libpng
run png "$here/fixture.png" "$here/fixture-animated.png"
loaded png libpng16.16.dylib
loaded png libz.1.dylib

link jpeg libjpeg
link tiff libtiff-4
# Emacs 29 and 30 ask only for this package, and use functions of libwebp too.
link webp libwebpdemux
link lcms lcms2
link sqlite sqlite3
link xml libxml-2.0
# Emacs 27 to 29 ask for this version.
link json 'jansson >= 2.7'
link tls gnutls
link dbus dbus-1
link pkcs11 p11-kit-1
link svg 'librsvg-2.0 pangocairo'

# From here on, the first place of the libraries is gone.
mv "$prefix" "$moved"
prefix="$moved"

run jpeg "$here/fixture.jpg"
loaded jpeg libjpeg.62.dylib
run tiff "$here/fixture.tiff" "$work/written.tiff"
for library in libtiff.6 libdeflate.0 libjpeg.62 libLerc.4 liblzma.5 libwebp.7 libz.1 libzstd.1; do
  loaded tiff "$library.dylib"
done
run webp "$here/fixture.webp" "$here/fixture-lossy.webp"
for library in libwebpdemux.2 libwebp.7 libsharpyuv.0; do
  loaded webp "$library.dylib"
done
run lcms
loaded lcms liblcms2.2.dylib
compile extension -dynamiclib "-I$prefix/include"
run sqlite "$work/extension"
loaded sqlite libsqlite3.0.dylib
run xml "$here/fixture-catalog.xml"
loaded xml libxml2.16.dylib
run json
loaded json libjansson.4.dylib

run svg "$here/fixture.svg" "$work/svg.png"
for library in librsvg-2.2 libcairo.2 libcairo-gobject.2 libdav1d.7 libfribidi.0 libgdk_pixbuf-2.0.0 \
  libgio-2.0.0 libglib-2.0.0 libgobject-2.0.0 libgraphite2.3 libharfbuzz.0 libpango-1.0.0 \
  libpangocairo-1.0.0 libpcre2-8.0 libpixman-1.0 libthai.0; do
  loaded svg "$library.dylib"
done

# giflib has no .pc file.
compile gif "-I$prefix/include" "-L$prefix/lib" -lgif "-Wl,-rpath,$prefix/lib"
run gif "$here/fixture.gif"
loaded gif libgif.7.dylib

run tls
for library in libgnutls.30 libgmp.10 libhogweed.7 libidn2.0 libnettle.9 libp11-kit.0 libtasn1.6 \
  libunistring.5 libz.1; do
  loaded tls "$library.dylib"
done

# Signs NAME ad hoc and with the hardened runtime, as an application needs it, with more
# arguments of codesign.
harden() {
  local name="$1"
  shift
  codesign --force --sign - --options runtime "$@" "$work/$name"
}

# The hardened runtime ignores DYLD_PRINT_LIBRARIES, so these programs cannot show what they
# loaded. The one above did that for libp11-kit.
harden pkcs11 --entitlements "$here/pkcs11.entitlements"
compile module -dynamiclib "-I$prefix/include/p11-kit-1"
run pkcs11 "$work/module"
harden svg --entitlements "$here/pkcs11.entitlements"
run svg "$here/fixture.svg" "$work/svg.png"
compile closure -lffi
harden closure
run closure

# The bus that the program starts listens here. The second and the third run ask this
# launchctl for the path, as they would ask the one of macOS for the bus of Homebrew.
socket="$sockets/bus"
mkdir "$work/launchd"
cat >"$work/launchd/launchctl" <<END
#!/bin/sh
if [ "\$*" = "getenv DBUS_LAUNCHD_SESSION_BUS_SOCKET" ]; then echo "$socket"; fi
END
chmod +x "$work/launchd/launchctl"
run dbus "$socket" "unix:path=$socket"
loaded dbus libdbus-1.3.dylib
run dbus "$socket" "" "$work/launchd"
run dbus "$socket" launchd:env=DBUS_LAUNCHD_SESSION_BUS_SOCKET "$work/launchd"

compile gccjit "-I$prefix/include" "-L$prefix/lib" -lgccjit "-Wl,-rpath,$prefix/lib"
compiled="$work/compiled.dylib"
run gccjit "$compiled"
for library in libgccjit.0 libgmp.10 libmpc.3 libmpfr.6 libz.1; do
  loaded gccjit "$library.dylib"
done

# Another program loads the compiled library, without libgccjit.
compile load
run load "$compiled"

# The library must have its own copy of one function from each static library in
# lib/gccjit. libSystem has the first one too, so the right result does not show it.
symbols="$(nm "$compiled")"
for symbol in ___udivti3 ___emutls_get_address ___gcc_nested_func_ptr_deleted; do
  if ! grep -q " [Tt] $symbol\$" <<<"$symbols"; then
    echo "the compiled library does not define $symbol:" >&2
    echo "$symbols" >&2
    exit 1
  fi
done

# Without a deployment target, GCC takes the version of the running system. A GCC
# that is older than the system can get this wrong.
expected="$(sw_vers -productVersion | cut -d . -f 1).0"
minimum="$(otool -l "$compiled" | awk '$1 == "minos" { print $2 }')"
if [[ "$minimum" != "$expected" ]]; then
  echo "the compiled library needs macOS $minimum instead of $expected" >&2
  exit 1
fi
echo "libgccjit compiled a library for macOS $minimum"

# Checks the release of Tree-sitter with this ABI. OLD is 1 if Emacs 29 and 30 use it.
tree_sitter() {
  local abi="$1" old="$2" releases
  releases=("$work/tree-sitter-$abi."*)
  prefix="${releases[0]}"
  if [[ ! -d "$prefix" ]]; then
    echo "there is no release of Tree-sitter $abi" >&2
    exit 1
  fi
  PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig" \
    link treesitter tree-sitter "$here/sums/parser.c" "-DOLD_FUNCTIONS=$old"
  run treesitter
  loaded treesitter "libtree-sitter.$abi.dylib"
}
tree_sitter 0.25 1
tree_sitter 0.27 0
