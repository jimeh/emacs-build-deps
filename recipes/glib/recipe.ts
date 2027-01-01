import type { PackageRecipe } from "../index.ts";

const frameworks = "/System/Library/Frameworks";

export const glib: PackageRecipe = {
  name: "glib",
  version: "2.90.3",
  revision: 1,
  source: {
    url: "https://download.gnome.org/sources/glib/2.90/glib-2.90.3.tar.xz",
    sha256: "03210c169b2e5f122fd7e12070c7423f4fbf9139cecdeb9c6a11ef4d46773574",
    directory: "glib-2.90.3",
  },
  patches: [
    "macos-27.patch",
    "no-translations.patch",
    "package-layout.patch",
    "system-libffi.patch",
    "tests-sandbox.patch",
  ],
  licenses: ["COPYING", "LICENSES/AFL-2.0.txt", "NOTICES.txt"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["meson", "ninja", "pkgconf"],
    "macos-x86_64": ["meson", "ninja", "pkgconf"],
  },
  buildDependencies: [],
  runtimeDependencies: ["pcre2", "zlib"],
  systemLibraries: [
    { path: "/usr/lib/libffi.dylib", headers: ["ffi/ffi.h"] },
    { path: "/usr/lib/libiconv.2.dylib", headers: ["iconv.h"] },
    { path: "/usr/lib/libobjc.A.dylib", headers: ["objc/message.h", "objc/runtime.h"] },
    { path: "/usr/lib/libresolv.9.dylib", headers: ["resolv.h"] },
    { path: `${frameworks}/AppKit.framework/Versions/C/AppKit`, headers: ["AppKit/AppKit.h"] },
    {
      path: `${frameworks}/CoreFoundation.framework/Versions/A/CoreFoundation`,
      headers: ["CoreFoundation/CoreFoundation.h"],
    },
    {
      path: `${frameworks}/CoreServices.framework/Versions/A/CoreServices`,
      headers: ["CoreServices/CoreServices.h"],
    },
    {
      path: `${frameworks}/Foundation.framework/Versions/C/Foundation`,
      headers: ["Foundation/Foundation.h"],
    },
  ],
  libraries: [
    { file: "libgio-2.0.0.dylib", links: ["libgio-2.0.dylib"] },
    { file: "libglib-2.0.0.dylib", links: ["libglib-2.0.dylib"] },
    { file: "libgmodule-2.0.0.dylib", links: ["libgmodule-2.0.dylib"] },
    { file: "libgobject-2.0.0.dylib", links: ["libgobject-2.0.dylib"] },
  ],
  headers: ["gio-unix-2.0", "glib-2.0"],
  pkgConfig: [
    "gio-2.0.pc",
    "gio-unix-2.0.pc",
    "glib-2.0.pc",
    "gmodule-2.0.pc",
    "gmodule-export-2.0.pc",
    "gmodule-no-export-2.0.pc",
    "gobject-2.0.pc",
  ],
  // Its tests talk to servers that they start themselves.
  localSockets: true,
  async build({ meson, prefix, run, writeNotices }) {
    await writeNotices(["gio", "glib", "gmodule", "gobject"], { unicode: true });
    await meson({
      configure: [
        "-Dnls=disabled",
        "-Dintrospection=disabled",
        "-Dman-pages=disabled",
        "-Ddtrace=disabled",
        "-Dsysprof=disabled",
        "-Dlibelf=disabled",
        // The libraries contain these. A file that somebody puts there must not change what
        // Emacs does, so the directories are ones that nobody can write to.
        "-Dgio_module_dir=/var/empty/gio/modules",
        "-Dcharsetalias_dir=/var/empty",
        "--localedir=/var/empty",
        "--localstatedir=/var",
      ],
      // On the runner of CI for Intel, the tests of locks take many times as long as on arm64.
      // And one test takes as long as macOS waits for a connection, which is 75 seconds.
      timeoutMultiplier: 20,
    });
    // The package does not have the library of these headers.
    await run(["rm", "-r", `${prefix}/include/glib-2.0/girepository`]);
    // The tests leave directories behind that nobody can delete files from.
    await run(["/bin/sh", "-ec", 'chmod -R u+rwx "$TMPDIR/"']);
  },
};
