/* Compiles functions with libgccjit. First it runs them in this process. Then it
   writes them into the shared library that the argument names, as Emacs does for
   each .eln file. */

#include <fenv.h>
#include <libgccjit.h>
#include <math.h>
#include <stdio.h>

#include "gccjit.h"

static gcc_jit_context *ctxt;

/* long NAME (long a, long b) { return a * b + 1; } */
static void add_multiply(void) {
  gcc_jit_type *type = gcc_jit_context_get_type(ctxt, GCC_JIT_TYPE_LONG);
  gcc_jit_param *params[] = {gcc_jit_context_new_param(ctxt, NULL, type, "a"),
                             gcc_jit_context_new_param(ctxt, NULL, type, "b")};
  gcc_jit_function *function = gcc_jit_context_new_function(
      ctxt, NULL, GCC_JIT_FUNCTION_EXPORTED, type, MULTIPLY, 2, params, 0);
  gcc_jit_block *block = gcc_jit_function_new_block(function, NULL);
  gcc_jit_rvalue *product = gcc_jit_context_new_binary_op(
      ctxt, NULL, GCC_JIT_BINARY_OP_MULT, type, gcc_jit_param_as_rvalue(params[0]),
      gcc_jit_param_as_rvalue(params[1]));
  gcc_jit_block_end_with_return(
      block, NULL,
      gcc_jit_context_new_binary_op(ctxt, NULL, GCC_JIT_BINARY_OP_PLUS, type, product,
                                    gcc_jit_context_one(ctxt, type)));
}

/* double NAME (double x) { return cos (x); }, which needs libSystem. */
static void add_cosine(void) {
  gcc_jit_type *type = gcc_jit_context_get_type(ctxt, GCC_JIT_TYPE_DOUBLE);
  gcc_jit_param *x = gcc_jit_context_new_param(ctxt, NULL, type, "x");
  gcc_jit_param *argument = gcc_jit_context_new_param(ctxt, NULL, type, "x");
  gcc_jit_function *imported = gcc_jit_context_new_function(
      ctxt, NULL, GCC_JIT_FUNCTION_IMPORTED, type, "cos", 1, &argument, 0);
  gcc_jit_function *function = gcc_jit_context_new_function(
      ctxt, NULL, GCC_JIT_FUNCTION_EXPORTED, type, COSINE, 1, &x, 0);
  gcc_jit_block *block = gcc_jit_function_new_block(function, NULL);
  gcc_jit_rvalue *value = gcc_jit_param_as_rvalue(x);
  gcc_jit_block_end_with_return(block, NULL,
                                gcc_jit_context_new_call(ctxt, NULL, imported, 1, &value));
}

/* unsigned __int128 NAME (unsigned __int128 a, unsigned __int128 b)
   { return a / b; }, which calls a function of libgcc.a. libSystem has it too, so
   test.sh checks that the shared library has its own copy. */
static void add_divide(void) {
  gcc_jit_type *type = gcc_jit_context_get_type(ctxt, GCC_JIT_TYPE_UINT128_T);
  gcc_jit_param *params[] = {gcc_jit_context_new_param(ctxt, NULL, type, "a"),
                             gcc_jit_context_new_param(ctxt, NULL, type, "b")};
  gcc_jit_function *function = gcc_jit_context_new_function(
      ctxt, NULL, GCC_JIT_FUNCTION_EXPORTED, type, DIVIDE, 2, params, 0);
  gcc_jit_block *block = gcc_jit_function_new_block(function, NULL);
  gcc_jit_block_end_with_return(
      block, NULL,
      gcc_jit_context_new_binary_op(ctxt, NULL, GCC_JIT_BINARY_OP_DIVIDE, type,
                                    gcc_jit_param_as_rvalue(params[0]),
                                    gcc_jit_param_as_rvalue(params[1])));
}

/* double NAME (double x, int n) {
     double before = __builtin_powi (x, n);
     fesetround (FE_UPWARD);
     return __builtin_powi (x, n) - before;
   }
   Only with -frounding-math does GCC know that the second call can have another
   result. The context before this one does not have the option. A libgccjit that
   keeps what it knows about builtins from there calls the function only once.
   This does not use rint, because it is one instruction on arm64, and GCC merges
   two of them even with the option. */
static void add_round(void) {
  gcc_jit_type *type = gcc_jit_context_get_type(ctxt, GCC_JIT_TYPE_DOUBLE);
  gcc_jit_type *integer = gcc_jit_context_get_type(ctxt, GCC_JIT_TYPE_INT);
  gcc_jit_param *params[] = {gcc_jit_context_new_param(ctxt, NULL, type, "x"),
                             gcc_jit_context_new_param(ctxt, NULL, integer, "n")};
  gcc_jit_rvalue *values[] = {gcc_jit_param_as_rvalue(params[0]),
                              gcc_jit_param_as_rvalue(params[1])};
  gcc_jit_param *argument = gcc_jit_context_new_param(ctxt, NULL, integer, "mode");
  gcc_jit_function *imported = gcc_jit_context_new_function(
      ctxt, NULL, GCC_JIT_FUNCTION_IMPORTED, integer, "fesetround", 1, &argument, 0);
  gcc_jit_function *power = gcc_jit_context_get_builtin_function(ctxt, "__builtin_powi");
  gcc_jit_function *function = gcc_jit_context_new_function(
      ctxt, NULL, GCC_JIT_FUNCTION_EXPORTED, type, ROUND, 2, params, 0);
  gcc_jit_block *block = gcc_jit_function_new_block(function, NULL);
  gcc_jit_rvalue *mode = gcc_jit_context_new_rvalue_from_int(ctxt, integer, FE_UPWARD);
  gcc_jit_lvalue *before = gcc_jit_function_new_local(function, NULL, type, "before");
  gcc_jit_block_add_assignment(block, NULL, before,
                               gcc_jit_context_new_call(ctxt, NULL, power, 2, values));
  gcc_jit_block_add_eval(block, NULL,
                         gcc_jit_context_new_call(ctxt, NULL, imported, 1, &mode));
  gcc_jit_block_end_with_return(
      block, NULL,
      gcc_jit_context_new_binary_op(ctxt, NULL, GCC_JIT_BINARY_OP_MINUS, type,
                                    gcc_jit_context_new_call(ctxt, NULL, power, 2, values),
                                    gcc_jit_lvalue_as_rvalue(before)));
}

static void start(void) {
  ctxt = gcc_jit_context_acquire();
  gcc_jit_context_set_int_option(ctxt, GCC_JIT_INT_OPTION_OPTIMIZATION_LEVEL, 2);
  add_multiply();
  add_cosine();
  add_divide();
}

int main(int argc, char **argv) {
  if (argc != 2) return 2;

  start();
  gcc_jit_result *result = gcc_jit_context_compile(ctxt);
  gcc_jit_context_release(ctxt);
  if (!result) return 1;
  int failed = check(gcc_jit_result_get_code(result, MULTIPLY),
                     gcc_jit_result_get_code(result, COSINE),
                     gcc_jit_result_get_code(result, DIVIDE));
  gcc_jit_result_release(result);
  if (failed) return 1;

  start();
  gcc_jit_context_add_command_line_option(ctxt, "-frounding-math");
  add_round();
  gcc_jit_context_compile_to_file(ctxt, GCC_JIT_OUTPUT_KIND_DYNAMIC_LIBRARY, argv[1]);
  const char *error = gcc_jit_context_get_first_error(ctxt);
  if (error) fprintf(stderr, "libgccjit: %s\n", error);
  gcc_jit_context_release(ctxt);
  return error ? 1 : 0;
}
