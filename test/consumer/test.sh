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
mkdir "$prefix"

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

# Compiles and runs NAME.c with the package PACKAGE and more arguments.
check() {
  local name="$1" package="$2" flags log="$work/$1.log"
  shift 2
  flags="$(pkg-config --cflags --libs "$package")"
  # shellcheck disable=SC2086 # pkg-config prints several arguments.
  cc -arch "$(uname -m)" -Wall -Wextra -Werror -o "$work/$name" "$here/$name.c" \
    $flags "-Wl,-rpath,$prefix/lib"
  if ! DYLD_PRINT_LIBRARIES=1 "$work/$name" "$@" 2>"$log"; then
    cat "$log" >&2
    exit 1
  fi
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
