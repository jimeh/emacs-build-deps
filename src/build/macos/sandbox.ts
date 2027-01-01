import { randomBytes } from "node:crypto";
import { realpath, symlink, unlink } from "node:fs/promises";
import { homedir } from "node:os";

/** Where other software lives that a build could find by accident. */
const foreign = ["/opt/homebrew", "/usr/local", "/opt/local", "/nix", "/Library/Frameworks"];

/**
 * Returns the command that runs another one without network, without access to
 * the user's files and other package managers, and with write access only to
 * the work directory.
 *
 * With `localSockets`, the command can use sockets on the addresses of this Mac and
 * below the work directory. It still cannot contact other computers. But "localhost" in
 * a profile means every address of this Mac, and the language has nothing narrower. So
 * other computers can reach a test server that listens on all of them.
 */
export async function sandbox(
  workDirectory: string,
  developerDirectory: string,
  { localSockets = false }: { localSockets?: boolean | undefined } = {},
): Promise<string[]> {
  // The rules only match real paths. For example, /tmp is a link.
  const home = await realpath(homedir());
  const work = await realpath(workDirectory);
  const hidden = [...foreign, home].map(subpath).join(" ");
  const sockets = localSockets
    ? `(allow network-bind network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))
(allow network* ${subpath(work)})
`
    : "";
  // The last matching rule wins. Metadata stays readable, because `mkdir -p` and
  // `cd` look at all parents of the work directory.
  const profile = `(version 1)
(allow default)
(deny network*)
${sockets}(deny file-read-data process-exec* ${hidden})
(allow file-read-data process-exec* ${subpath(work)} ${subpath(developerDirectory)})
(deny file-write*)
(allow file-write* ${subpath(work)} (subpath "/dev"))
`;
  return ["/usr/bin/sandbox-exec", "-p", profile];
}

/**
 * Calls the function with a short path that leads to the directory. The path of a socket
 * has at most 104 bytes, and the work directory alone can need most of them. The sandbox
 * checks where a link leads to, so this gives no access to anything else.
 */
export async function withShortPath<T>(
  directory: string,
  use: (link: string) => Promise<T>,
): Promise<T> {
  // Everyone can write here, but nobody can guess the name. If it exists, this fails.
  const link = `/private/tmp/ebd-${randomBytes(8).toString("hex")}`;
  await symlink(directory, link);
  try {
    return await use(link);
  } finally {
    await unlink(link);
  }
}

function subpath(directory: string): string {
  if (/["\\]/.test(directory)) {
    throw new Error(`the sandbox does not support the path ${directory}`);
  }
  return `(subpath "${directory}")`;
}
