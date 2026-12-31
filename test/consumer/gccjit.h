#include <math.h>
#include <stdio.h>

#define MULTIPLY "multiply_and_add_one"
#define COSINE "cosine"
#define DIVIDE "divide"
#define ROUND "power_rounding_error"

typedef long multiply_function(long, long);
typedef double cosine_function(double);
typedef unsigned __int128 divide_function(unsigned __int128, unsigned __int128);
typedef double round_function(double, int);

/* Calls the compiled functions, and returns 0 if the results are right. */
static inline int check(void *multiply, void *cosine, void *divide) {
  if (!multiply || !cosine || !divide) {
    fprintf(stderr, "a function is missing\n");
    return 1;
  }
  long product = ((multiply_function *)multiply)(6, 7);
  double one = ((cosine_function *)cosine)(0.0);
  unsigned __int128 high = (unsigned __int128)21 << 64;
  unsigned __int128 quotient = ((divide_function *)divide)(high, (unsigned __int128)3 << 64);
  if (product != 43 || one != 1.0 || quotient != 7) {
    fprintf(stderr, "wrong results: %ld %f %ld\n", product, one, (long)quotient);
    return 1;
  }
  printf("compiled functions work\n");
  return 0;
}
