/* Loads the shared library from gccjit.c, and calls its functions. This does not
   use libgccjit, so the library must work without it. */

#include <dlfcn.h>
#include <fenv.h>
#include <float.h>

#include "gccjit.h"

/* The square of 1 + e is 1 + 2e + e * e. The last part does not fit into a double, so
   the results that are rounded down and up differ by e. The compiler cannot see what
   the function does, so it cannot move the changes of the rounding mode. */
static int check_round(void *round) {
  if (!round) {
    fprintf(stderr, "the function for rounding is missing\n");
    return 1;
  }
  int mode = fegetround();
  fesetround(FE_DOWNWARD);
  double difference = ((round_function *)round)(1.0 + DBL_EPSILON, 2);
  fesetround(mode);
  if (difference != DBL_EPSILON) {
    fprintf(stderr, "a function with -frounding-math returned %g instead of %g\n", difference,
            DBL_EPSILON);
    return 1;
  }
  return 0;
}

int main(int argc, char **argv) {
  void *library = dlopen(argc > 1 ? argv[1] : "", RTLD_NOW);
  if (!library) {
    fprintf(stderr, "%s\n", dlerror());
    return 1;
  }
  if (check(dlsym(library, MULTIPLY), dlsym(library, COSINE), dlsym(library, DIVIDE)))
    return 1;
  return check_round(dlsym(library, ROUND));
}
