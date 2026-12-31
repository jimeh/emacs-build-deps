#include <lcms2.h>
#include <math.h>
#include <stdio.h>

int main(void) {
  /* The first pair of the test data for CIEDE2000 by Sharma, Wu, and Dalal. */
  const cmsCIELab first = {50, 2.6772, -79.7751}, second = {50, 0, -82.7485};
  const double want = 2.0425;

  double got = cmsCIE2000DeltaE(&first, &second, 1, 1, 1);
  /* This is also wrong if the result is not a number. */
  if (!(fabs(got - want) <= 0.00005)) {
    fprintf(stderr, "the difference of the colours is %f, not %f\n", got, want);
    return 1;
  }
  printf("Little CMS %d: the difference of two colours is %.4f\n", cmsGetEncodedCMMversion(), got);
  return 0;
}
