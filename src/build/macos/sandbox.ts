import { realpath } from "node:fs/promises";
import { homedir } from "node:os";

/** Where other software lives that a build could find by accident. */
const foreign = ["/opt/homebrew", "/usr/local", "/opt/local", "/nix", "/Library/Frameworks"];

/**
 * Returns the command that runs another one without network, without access to
 * the user's files and other package managers, and with write access only to
 * the work directory.
 */
export async function sandbox(
  workDirectory: string,
  developerDirectory: string,
): Promise<string[]> {
  // The rules only match real paths. For example, /tmp is a link.
  const home = await realpath(homedir());
  const work = await realpath(workDirectory);
  const hidden = [...foreign, home].map(subpath).join(" ");
  // The last matching rule wins. Metadata stays readable, because `mkdir -p` and
  // `cd` look at all parents of the work directory.
  const profile = `(version 1)
(allow default)
(deny network*)
(deny file-read-data process-exec* ${hidden})
(allow file-read-data process-exec* ${subpath(work)} ${subpath(developerDirectory)})
(deny file-write*)
(allow file-write* ${subpath(work)} (subpath "/dev"))
`;
  return ["/usr/bin/sandbox-exec", "-p", profile];
}

function subpath(directory: string): string {
  if (/["\\]/.test(directory)) {
    throw new Error(`the sandbox does not support the path ${directory}`);
  }
  return `(subpath "${directory}")`;
}
