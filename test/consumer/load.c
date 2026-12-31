/* Loads the shared library from gccjit.c, and calls its functions. This does not
   use libgccjit, so the library must work without it. */

#include <dlfcn.h>

#include "gccjit.h"

int main(int argc, char **argv) {
  void *library = dlopen(argc > 1 ? argv[1] : "", RTLD_NOW);
  if (!library) {
    fprintf(stderr, "%s\n", dlerror());
    return 1;
  }
  return check(dlsym(library, MULTIPLY), dlsym(library, COSINE), dlsym(library, DIVIDE));
}
