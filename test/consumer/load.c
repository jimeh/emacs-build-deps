/* Loads the shared library from gccjit.c, and calls its functions. This does not
   use libgccjit, so the library must work without it. */

#include <dlfcn.h>
#include <pthread.h>

#include "gccjit.h"

static count_function *count;
static int in_thread;

static void *run_thread(void *argument) {
  in_thread = count();
  return argument;
}

/* Each thread has its own counter. */
static int check_count(void) {
  pthread_t thread;
  if (!count) {
    fprintf(stderr, "the function that counts is missing\n");
    return 1;
  }
  int first = count();
  if (pthread_create(&thread, NULL, run_thread, NULL) || pthread_join(thread, NULL)) {
    fprintf(stderr, "cannot run a thread\n");
    return 1;
  }
  int second = count();
  if (first != 1 || in_thread != 1 || second != 2) {
    fprintf(stderr, "wrong counts: %d %d, and %d in a thread\n", first, second, in_thread);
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
  count = (count_function *)dlsym(library, COUNT);
  return check_count();
}
