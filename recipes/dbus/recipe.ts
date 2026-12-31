import { dirname, join } from "node:path";
import type { PackageRecipe } from "../index.ts";

// Starts a private bus, and asks it for the names on it. dbus-run-session stops the bus
// again. The configuration is that of a session bus, but with a socket that needs no launchd.
const exchange = `
sed "s|launchd:env=DBUS_LAUNCHD_SESSION_BUS_SOCKET|unix:tmpdir=$TMPDIR|" bus/session.conf >check.conf
tools/dbus-run-session --dbus-daemon="$PWD/bus/dbus-daemon" --config-file="$PWD/check.conf" -- \\
  tools/dbus-send --session --print-reply --dest=org.freedesktop.DBus \\
  /org/freedesktop/DBus org.freedesktop.DBus.ListNames
`;

// For the package, and for the build that only runs tests.
const options = [
  "-Dx11_autolaunch=disabled",
  "-Ddoxygen_docs=disabled",
  "-Dducktype_docs=disabled",
  "-Dqt_help=disabled",
  "-Dxml_docs=disabled",
  // These tests need GLib.
  "-Dmodular_tests=disabled",
];

export const dbus: PackageRecipe = {
  name: "dbus",
  version: "1.16.6",
  revision: 1,
  source: {
    url: "https://dbus.freedesktop.org/releases/dbus/dbus-1.16.6.tar.xz",
    sha256: "b22886548ec21a2a8347b47f32f0b97ec911c4cac86c421dc1e9ac52ed4d354a",
    directory: "dbus-1.16.6",
  },
  patches: ["open-files.patch", "relocatable.patch", "test-socket.patch"],
  licenses: [
    "COPYING",
    "LICENSES/AFL-2.1.txt",
    "LICENSES/GPL-2.0-or-later.txt",
    // For dbus-arch-deps.h.
    "LICENSES/AFL-2.0.txt",
    // For parts of dbus-hash.c and dbus-sha.c.
    "LICENSES/TCL.txt",
    "LICENSES/LicenseRef-pycrypto-orig.txt",
    // This one has the MIT license, with the owners of the copyright.
    "dbus/dbus-server-launchd.c",
  ],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["python3"],
  downloadedTools: {
    "macos-arm64": ["meson", "ninja"],
    "macos-x86_64": ["meson", "ninja"],
  },
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libdbus-1.3.dylib", links: ["libdbus-1.dylib"] }],
  headers: ["dbus-1.0"],
  pkgConfig: ["dbus-1.pc"],
  localSockets: true,
  async build({ source, jobs, meson, run }) {
    await meson({
      configure: [
        ...options,
        // The library contains paths below these: the ID of the machine, and the socket of
        // the system bus. That is /var/run/dbus/system_bus_socket, as the specification says.
        "--sysconfdir=/etc",
        "--localstatedir=/var",
        // Otherwise the library contains the temporary directory of the build.
        "-Dsession_socket_dir=/tmp",
        // Without an address, the library asks launchd for the session bus.
        "-Dlaunchd=enabled",
      ],
      // The rest belongs to the daemon, and has files for /etc and /Library.
      install: ["--tags=runtime,devel"],
    });
    await run(["/bin/sh", "-ec", exchange], join(dirname(source), "objects"));

    // Most tests need functions that make the library insecure, so they get their own build.
    // Their bus must not ask launchd for its socket, because launchd does not start it.
    const objects = join(dirname(source), "tests");
    await run([
      "meson.py",
      "setup",
      "--buildtype=release",
      "--wrap-mode=nodownload",
      ...options,
      "-Dlaunchd=disabled",
      "-Dintrusive_tests=true",
      // Without this, many tests compare nothing.
      "-Dasserts=true",
      objects,
    ]);
    await run(["meson.py", "compile", "-C", objects, `-j${jobs}`]);
    await run(["meson.py", "test", "-C", objects, "--print-errorlogs", `--num-processes=${jobs}`]);
  },
};
