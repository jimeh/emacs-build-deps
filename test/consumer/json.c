/* Uses Jansson as src/json.c of Emacs 27 to 29 does, with the same functions and flags. */

#include <jansson.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Emacs 29 sets JSON_ALLOW_NUL. Without it, Jansson does not read the null character. */
#define TEXT                                                                                       \
  "{\"text\":\"\xc5\x82\\u0000\xe2\x82\xac\",\"list\":[null,true,false,-9007199254740993,0.1],"    \
  "\"empty\":{}}"

static int allocated;

static void *count_malloc(size_t size) {
  void *memory = malloc(size);
  if (memory) allocated++;
  return memory;
}

static void count_free(void *memory) {
  if (memory) allocated--;
  free(memory);
}

static int fail(const char *what) {
  fprintf(stderr, "%s\n", what);
  return 1;
}

struct buffer {
  char text[256];
  size_t size;
};

static int append(const char *text, size_t size, void *data) {
  struct buffer *buffer = data;
  if (size >= sizeof buffer->text - buffer->size) return -1;
  memcpy(buffer->text + buffer->size, text, size);
  buffer->size += size;
  return 0;
}

static int refuse(const char *text, size_t size, void *data) {
  (void)text, (void)size, (void)data;
  return -1;
}

/* Returns only a few bytes at a time, as Emacs does before and after the gap of its buffer. */
static size_t read_part(void *target, size_t size, void *data) {
  const char **rest = data;
  size_t length = strnlen(*rest, size < 5 ? size : 5);
  memcpy(target, *rest, length);
  *rest += length;
  return length;
}

static json_t *create(void) {
  json_t *list = json_array(), *object = json_object();
  json_array_append_new(list, json_null());
  json_array_append_new(list, json_true());
  json_array_append_new(list, json_false());
  json_array_append_new(list, json_integer(-9007199254740993));
  json_array_append_new(list, json_real(0.1));
  json_object_set_new(object, "text", json_stringn("\xc5\x82\0\xe2\x82\xac", 6));
  json_object_set_new(object, "list", list);
  json_object_set_new(object, "empty", json_object());
  return object;
}

static int check_values(json_t *object) {
  static const json_type types[] = {JSON_NULL, JSON_TRUE, JSON_FALSE, JSON_INTEGER, JSON_REAL};
  static const char *const keys[] = {"text", "list", "empty"};
  const char *key;
  json_t *value, *text = json_object_get(object, "text"), *list = json_object_get(object, "list");
  size_t i = 0;

  if (json_object_size(object) != 3) return fail("the object has the wrong size");
  json_object_foreach(object, key, value) {
    if (i == 3 || strcmp(key, keys[i++]) != 0) return fail("the keys have the wrong order");
    if (value != json_object_get(object, key)) return fail("a key has the wrong value");
  }
  if (i != 3) return fail("some keys are missing");
  if (json_string_length(text) != 6 || memcmp(json_string_value(text), "\xc5\x82\0\xe2\x82\xac", 6))
    return fail("the string is wrong");
  if (json_array_size(list) != 5) return fail("the array has the wrong size");
  for (i = 0; i < 5; i++) {
    if (json_typeof(json_array_get(list, i)) != types[i]) return fail("a type is wrong");
  }
  if (json_integer_value(json_array_get(list, 3)) != -9007199254740993 ||
      json_real_value(json_array_get(list, 4)) != 0.1)
    return fail("a number is wrong");
  return 0;
}

/* Emacs 28 and 29 also write and read a value that is not in an array or object. */
static int check_single_value(void) {
  json_error_t error;
  json_t *value = json_integer(42);
  char *text = json_dumps(value, JSON_COMPACT | JSON_ENCODE_ANY);
  json_decref(value);
  if (!text || strcmp(text, "42") != 0) return fail("json_dumps did not write a single value");
  value = json_loads(text, JSON_DECODE_ANY | JSON_ALLOW_NUL, &error);
  if (!value || json_integer_value(value) != 42)
    return fail("json_loads did not read a single value");
  json_decref(value);
  count_free(text);
  return 0;
}

static int check_error(const char *text, enum json_error_code code) {
  json_error_t error;
  json_t *value = json_loads(text, JSON_DECODE_ANY | JSON_ALLOW_NUL, &error);
  if (!value && json_error_code(&error) == code) return 0;
  fprintf(stderr, "the error for %s is wrong\n", text);
  return 1;
}

int main(void) {
  static const char two_values[] = TEXT " [1]";
  const char *rest = two_values;
  struct buffer buffer = {.size = 0};
  json_error_t error;

  json_set_alloc_funcs(count_malloc, count_free);

  json_t *object = create();
  char *text = json_dumps(object, JSON_COMPACT | JSON_ENCODE_ANY);
  if (!text || strcmp(text, TEXT) != 0) {
    fprintf(stderr, "json_dumps wrote %s\n", text ? text : "nothing");
    return 1;
  }
  if (json_dump_callback(object, append, &buffer, JSON_COMPACT | JSON_ENCODE_ANY) != 0 ||
      buffer.size != strlen(text) || memcmp(buffer.text, text, buffer.size) != 0)
    return fail("json_dump_callback wrote something else");
  if (json_dump_callback(object, refuse, NULL, JSON_COMPACT | JSON_ENCODE_ANY) != -1)
    return fail("json_dump_callback hides an error of the callback");
  json_decref(object);

  object = json_loads(text, JSON_DECODE_ANY | JSON_ALLOW_NUL, &error);
  if (!object || check_values(object)) return fail("json_loads failed");
  json_decref(object);
  count_free(text);

  /* Emacs reads one value from a buffer, and then continues after it. */
  object = json_load_callback(read_part, &rest,
                              JSON_DECODE_ANY | JSON_DISABLE_EOF_CHECK | JSON_ALLOW_NUL, &error);
  if (!object || check_values(object)) return fail("json_load_callback failed");
  if (error.position != (int)strlen(TEXT)) return fail("the position after the value is wrong");
  json_decref(object);

  if (check_single_value()) return 1;

  /* Emacs has its own kind of error for the first two. */
  if (check_error("[1,", json_error_premature_end_of_input) ||
      check_error("[1] 2", json_error_end_of_input_expected) ||
      check_error("[1 2]", json_error_invalid_syntax))
    return 1;
  if (allocated != 0) return fail("Jansson did not free all memory with the function of the program");
  printf("Jansson %s: wrote and read all kinds of values\n", JANSSON_VERSION);
  return 0;
}
