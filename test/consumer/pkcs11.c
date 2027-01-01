/* Loads the module from module.c more often than p11-kit has precompiled functions for. It
   then makes functions while it runs, with libffi. This program has the hardened runtime. */

#include <dlfcn.h>
#include <p11-kit/p11-kit.h>
#include <stdio.h>
#include <string.h>

#include "pkcs11.h"

#define COUNT 100

/* Tells if the function is a part of libp11-kit, and not made while the program runs. */
static int is_precompiled(CK_C_OpenSession function) {
  Dl_info info;
  return dladdr((void *)function, &info) && strstr(info.dli_fname, "libp11-kit") != NULL;
}

/* Opens a session through the functions that p11-kit made for one user of the module. */
static int call(CK_FUNCTION_LIST *module) {
  CK_SESSION_HANDLE session = 0;
  CK_RV result = p11_kit_module_initialize(module);
  if (result == CKR_OK)
    result = module->C_OpenSession(SLOT, CKF_SERIAL_SESSION, NULL, NULL, &session);
  if (result != CKR_OK || session != SESSION) {
    fprintf(stderr, "the module answered %#lx, and gave the session %lu\n", result, session);
    return 1;
  }
  return p11_kit_module_finalize(module) != CKR_OK;
}

int main(int argc, char **argv) {
  static CK_FUNCTION_LIST *modules[COUNT];

  if (argc != 2) return 2;
  for (int i = 0; i < COUNT; i++) {
    modules[i] = p11_kit_module_load(argv[1], 0);
    if (!modules[i]) {
      const char *message = p11_kit_message();
      fprintf(stderr, "cannot load the module: %s\n", message ? message : "no reason");
      return 1;
    }
  }
  CK_FUNCTION_LIST *first = modules[0], *last = modules[COUNT - 1];
  if (!is_precompiled(first->C_OpenSession) || is_precompiled(last->C_OpenSession)) {
    fprintf(stderr, "only the first function must be a part of libp11-kit\n");
    return 1;
  }
  if (call(first) || call(last)) return 1;
  for (int i = 0; i < COUNT; i++) p11_kit_module_release(modules[i]);
  printf("p11-kit: a precompiled function and one from libffi called the module\n");
  return 0;
}
