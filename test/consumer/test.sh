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
trap 'rm -rf "$work"' EXIT
# The dynamic linker prints real paths, and /var is a link.
work="$(cd "$work" && pwd -P)"
prefix="$work/prefix"
mkdir "$prefix" "$work/home" "$work/tmp"

unset "${!DYLD_@}" PKG_CONFIG_PATH CPATH LIBRARY_PATH CFLAGS LDFLAGS
export PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig"

for release in "$releases"/*/; do
  (
    cd "$release"
    echo "== $(basename "$release")"
    archive="$(awk -v end="-$platform.tar.xz" \
      'substr($2, length($2) - length(end) + 1) == end { print $2 }' SHA256SUMS)"
    # The source of a release that is already published is not here.
    shasum -a 256 --check --strict --ignore-missing SHA256SUMS
    tar -xf "$archive" -C "$prefix"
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

# Compiles and runs NAME.c with the package PACKAGE and more arguments.
check() {
  local name="$1" package="$2" flags
  shift 2
  flags="$(pkg-config --cflags --libs "$package")"
  # shellcheck disable=SC2086 # pkg-config prints several arguments.
  compile "$name" $flags "-Wl,-rpath,$prefix/lib"
  run "$name" "$@"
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

check zlib zlib
loaded zlib libz.1.dylib
check png libpng "$here/fixture.png"
loaded png libpng16.16.dylib
loaded png libz.1.dylib

# From here on, the first place of the libraries is gone.
mv "$prefix" "$work/moved prefix"
prefix="$work/moved prefix"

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
