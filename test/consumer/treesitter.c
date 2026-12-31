/* Parses sums with the parser in sums/parser.c, and finds the numbers with a query.
   The program `tree-sitter` 0.25.10 made that file and tree_sitter/parser.h from
   sums/grammar.json. */

#include <stdio.h>
#include <string.h>
#include <tree_sitter/api.h>

const TSLanguage *tree_sitter_sums(void);

/* Emacs 29 and 30 call the first function, and later versions the second one. */
static uint32_t language_version(const TSLanguage *language) {
#if OLD_FUNCTIONS
  return ts_language_version(language);
#else
  return ts_language_abi_version(language);
#endif
}

int main(void) {
  static const char text[] = "1 + 20;\n300;\n", query_text[] = "(sum (number) @number)";
  static const char *const numbers[] = {"1", "20", "300"};
  const TSLanguage *language = tree_sitter_sums();
  TSParser *parser = ts_parser_new();
  TSQueryError error;
  TSQueryMatch match;
  uint32_t offset, index, found = 0;

  if (language_version(language) != 14) {
    fprintf(stderr, "the parser has the version %u\n", language_version(language));
    return 1;
  }
  if (!ts_parser_set_language(parser, language)) {
    fprintf(stderr, "the library does not accept the parser\n");
    return 1;
  }
  TSTree *tree = ts_parser_parse_string(parser, NULL, text, sizeof text - 1);
  TSNode root = ts_tree_root_node(tree);
  if (ts_node_has_error(root) || ts_node_named_child_count(root) != 2) {
    fprintf(stderr, "the tree is %s\n", ts_node_string(root));
    return 1;
  }

  TSQuery *query = ts_query_new(language, query_text, sizeof query_text - 1, &offset, &error);
  if (!query) {
    fprintf(stderr, "the query has the error %d at %u\n", (int)error, offset);
    return 1;
  }
  TSQueryCursor *cursor = ts_query_cursor_new();
  ts_query_cursor_exec(cursor, query, root);
  for (; ts_query_cursor_next_capture(cursor, &match, &index); found++) {
    TSNode node = match.captures[index].node;
    uint32_t start = ts_node_start_byte(node), length = ts_node_end_byte(node) - start;
    if (found == 3 || length != strlen(numbers[found]) ||
        strncmp(text + start, numbers[found], length) != 0) {
      fprintf(stderr, "match %u is at %u\n", found, start);
      return 1;
    }
  }
  if (found != 3) {
    fprintf(stderr, "the query found %u numbers\n", found);
    return 1;
  }
  ts_query_cursor_delete(cursor);
  ts_query_delete(query);
  ts_tree_delete(tree);
  ts_parser_delete(parser);
  printf("Tree-sitter: the query found all numbers\n");
  return 0;
}
