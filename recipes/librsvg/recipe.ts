import type { PackageRecipe } from "../index.ts";

export const librsvg: PackageRecipe = {
  name: "librsvg",
  version: "2.62.4",
  revision: 1,
  source: {
    url: "https://download.gnome.org/sources/librsvg/2.62/librsvg-2.62.4.tar.xz",
    sha256: "c982b8157a054b803493bf994d31e50105eb948dd8da6b4ab9734e8d392712a3",
    directory: "librsvg-2.62.4",
  },
  cargoLock: "Cargo.lock",
  patches: ["no-cargo-c.patch", "no-freetype.patch", "tests-coretext.patch"],
  licenses: ["COPYING.LIB", "RUST-CRATES.txt", "RUST-STANDARD-LIBRARY.html"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["meson", "ninja", "pkgconf", "rust-arm64"],
    "macos-x86_64": ["meson", "ninja", "pkgconf", "rust-x86_64"],
  },
  buildDependencies: [],
  runtimeDependencies: ["cairo", "dav1d", "gdk-pixbuf", "glib", "libxml2", "pango"],
  // The linker removes the Rust code that uses this library, but still loads it.
  systemLibraries: [{ path: "/usr/lib/libobjc.A.dylib", headers: [] }],
  libraries: [{ file: "librsvg-2.2.dylib", links: ["librsvg-2.dylib"] }],
  headers: ["librsvg-2.0"],
  pkgConfig: ["librsvg-2.0.pc"],
  async build({ meson, writeCrateLicenses }) {
    await writeCrateLicenses({ name: "librsvg-c", features: ["avif", "capi", "pixbuf"] });
    await meson({
      configure: [
        "-Davif=enabled",
        "-Dpixbuf=enabled",
        "-Dpixbuf-loader=disabled",
        "-Drsvg-convert=disabled",
        "-Ddocs=disabled",
        "-Dintrospection=disabled",
        "-Dvala=disabled",
      ],
    });
  },
};
