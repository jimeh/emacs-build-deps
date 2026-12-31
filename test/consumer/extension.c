/* An extension for SQLite with the function twice(NUMBER). sqlite.c loads it. */

#include <sqlite3ext.h>
#include <stddef.h>

SQLITE_EXTENSION_INIT1

static void twice(sqlite3_context *context, int count, sqlite3_value **values) {
  (void)count;
  sqlite3_result_int(context, 2 * sqlite3_value_int(values[0]));
}

int sqlite3_extension_init(sqlite3 *database, char **error, const sqlite3_api_routines *api);
int sqlite3_extension_init(sqlite3 *database, char **error, const sqlite3_api_routines *api) {
  SQLITE_EXTENSION_INIT2(api);
  (void)error;
  return sqlite3_create_function(database, "twice", 1, SQLITE_UTF8, NULL, twice, NULL, NULL);
}
