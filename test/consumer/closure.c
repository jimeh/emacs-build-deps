/* Makes a function with the libffi of macOS. This program has the hardened runtime and no
   entitlements, so it shows that a program needs none for this. */

#include <ffi/ffi.h>
#include <stdio.h>

static void add(ffi_cif *cif, void *result, void **arguments, void *data) {
  (void)cif;
  *(ffi_sarg *)result = *(int *)arguments[0] + *(int *)data;
}

int main(void) {
  ffi_cif cif;
  ffi_type *types[] = {&ffi_type_sint};
  void *code = NULL;
  int number = 40;
  ffi_closure *closure = ffi_closure_alloc(sizeof *closure, &code);

  if (!closure || ffi_prep_cif(&cif, FFI_DEFAULT_ABI, 1, &ffi_type_sint, types) != FFI_OK ||
      ffi_prep_closure_loc(closure, &cif, add, &number, code) != FFI_OK) {
    fprintf(stderr, "libffi cannot make a function\n");
    return 1;
  }
  int result = ((int (*)(int))code)(2);
  ffi_closure_free(closure);
  if (result != 42) {
    fprintf(stderr, "the function returned %d\n", result);
    return 1;
  }
  printf("libffi: a function works without entitlements\n");
  return 0;
}
