import { join } from "node:path";
import type { PackageRecipe } from "../index.ts";

const version = "3.55.0";

// Uses full-text search, a query that needs parentheses, an R-tree, and some optional
// functions. The last two results are a default, and the number of options and limits that
// were found.
const statements = `
CREATE VIRTUAL TABLE new USING fts5(text);
INSERT INTO new VALUES ('one'), ('two');
CREATE VIRTUAL TABLE old USING fts4(text);
INSERT INTO old VALUES ('one two'), ('one three'), ('two three');
CREATE VIRTUAL TABLE ranges USING rtree(id, low, high);
INSERT INTO ranges VALUES (1, 0, 2), (2, 4, 6);
SELECT sqlite_version(),
  (SELECT text FROM new WHERE new MATCH 'two'),
  (SELECT count(*) FROM old WHERE old MATCH 'one AND (two OR three)'),
  (SELECT id FROM ranges WHERE low <= 5 AND high >= 5),
  (SELECT integrity_check FROM pragma_integrity_check),
  (SELECT count(*) > 0 FROM dbstat),
  soundex('Emacs'),
  geopoly_area('[[0,0],[1,0],[1,1],[0,1],[0,0]]'),
  (SELECT secure_delete FROM pragma_secure_delete),
  (SELECT count(*) FROM pragma_compile_options WHERE compile_options IN (
    'ENABLE_PREUPDATE_HOOK', 'ENABLE_RBU', 'ENABLE_SESSION', 'ENABLE_STMT_SCANSTATUS',
    'ENABLE_UNLOCK_NOTIFY', 'MAX_EXPR_DEPTH=10000', 'MAX_VARIABLE_NUMBER=250000'));
`;
const expected = `${version}|two|2|2|ok|1|E520|1.0|1|7`;

// The options and limits of Nix, for which configure has no argument.
const definitions = [
  // Without this, queries of FTS3 and FTS4 have another syntax than with the SQLite of
  // macOS and of other distributions.
  "ENABLE_FTS3_PARENTHESIS",
  "ENABLE_UNLOCK_NOTIFY",
  "MAX_EXPR_DEPTH=10000",
  "MAX_VARIABLE_NUMBER=250000",
  "SECURE_DELETE",
  "SOUNDEX",
];

export const sqlite: PackageRecipe = {
  name: "sqlite",
  version,
  revision: 1,
  source: {
    url: "https://www.sqlite.org/2026/sqlite-autoconf-3550000.tar.gz",
    sha256: "1d9c4569215c99f8e8e1c4a8aa405a89105de45bb1ce010a6bfba9dfa74049e8",
    directory: "sqlite-autoconf-3550000",
  },
  patches: ["no-zlib.patch"],
  // SQLite is in the public domain, and this file says so.
  licenses: ["tea/license.terms"],
  platforms: ["macos-arm64", "macos-x86_64"],
  hostTools: ["make"],
  buildDependencies: [],
  runtimeDependencies: [],
  systemLibraries: [],
  libraries: [{ file: "libsqlite3.0.dylib", links: ["libsqlite3.dylib"] }],
  headers: ["sqlite3.h", "sqlite3ext.h"],
  pkgConfig: ["sqlite3.pc"],
  async build({ prefix, jobs, run }) {
    await run([
      "./configure",
      `--prefix=${prefix}`,
      "--disable-static",
      "--disable-readline",
      // The check below must use the library, and not a copy of it in the program.
      "--disable-static-shell",
      "--column-metadata",
      "--fts3",
      "--fts4",
      "--fts5",
      "--rtree",
      "--dbstat",
      "--geopoly",
      "--rbu",
      "--scanstatus",
      "--session",
      `CPPFLAGS=${definitions.map((definition) => `-DSQLITE_${definition}`).join(" ")}`,
    ]);
    await run(["make", `-j${jobs}`]);
    await run(["make", "install"]);

    // The archive has no tests.
    const check = 'found="$("$1" :memory: "$2")" || exit 1; echo "$found"; test "$found" = "$3"';
    const program = join(prefix, "bin/sqlite3");
    await run(["/bin/sh", "-c", check, "sh", program, statements, expected]);
  },
};
