/* Searches text, and loads the extension from extension.c. */

#include <sqlite3.h>
#include <stdio.h>
#include <string.h>

static sqlite3 *database;

/* Checks the first column of the first row. */
static int check(const char *query, const char *want) {
  sqlite3_stmt *statement;
  if (sqlite3_prepare_v2(database, query, -1, &statement, NULL) != SQLITE_OK ||
      sqlite3_step(statement) != SQLITE_ROW) {
    fprintf(stderr, "%s: %s\n", query, sqlite3_errmsg(database));
    return 1;
  }
  const char *got = (const char *)sqlite3_column_text(statement, 0);
  if (!got || strcmp(got, want) != 0) {
    fprintf(stderr, "%s: the result is %s, not %s\n", query, got ? got : "null", want);
    return 1;
  }
  return sqlite3_finalize(statement) != SQLITE_OK;
}

int main(int argc, char **argv) {
  char *error = NULL;

  if (argc != 2) return 2;
  if (strcmp(sqlite3_libversion(), SQLITE_VERSION) != 0) {
    fprintf(stderr, "SQLite is %s, but sqlite3.h is %s\n", sqlite3_libversion(), SQLITE_VERSION);
    return 1;
  }
  if (sqlite3_open(":memory:", &database) != SQLITE_OK ||
      sqlite3_exec(database,
                   "CREATE VIRTUAL TABLE notes USING fts5(text);"
                   "INSERT INTO notes VALUES ('a red apple'), ('a green pear');",
                   NULL, NULL, &error) != SQLITE_OK) {
    fprintf(stderr, "%s\n", error ? error : sqlite3_errmsg(database));
    return 1;
  }
  if (check("SELECT text FROM notes WHERE notes MATCH 'pear'", "a green pear")) return 1;

  if (sqlite3_db_config(database, SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION, 1, NULL) != SQLITE_OK ||
      sqlite3_load_extension(database, argv[1], NULL, &error) != SQLITE_OK) {
    fprintf(stderr, "%s\n", error ? error : sqlite3_errmsg(database));
    return 1;
  }
  if (check("SELECT twice(21)", "42")) return 1;
  if (sqlite3_close(database) != SQLITE_OK) return 1;
  printf("SQLite %s: found text, and called an extension\n", sqlite3_libversion());
  return 0;
}
