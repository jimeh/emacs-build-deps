#include <stdio.h>
#include <string.h>
#include <zlib.h>

int main(void) {
  static unsigned char input[100000], packed[110000], output[100000];
  uLongf packed_size = sizeof packed, output_size = sizeof output;

  for (size_t i = 0; i < sizeof input; i++)
    input[i] = (unsigned char)(i * i >> 8);

  if (strcmp(zlibVersion(), ZLIB_VERSION) != 0) {
    fprintf(stderr, "zlib is %s, but zlib.h is %s\n", zlibVersion(),
            ZLIB_VERSION);
    return 1;
  }
  if (compress(packed, &packed_size, input, sizeof input) != Z_OK ||
      packed_size >= sizeof input ||
      uncompress(output, &output_size, packed, packed_size) != Z_OK ||
      output_size != sizeof input ||
      memcmp(input, output, sizeof input) != 0) {
    fprintf(stderr, "the round trip failed\n");
    return 1;
  }
  printf("zlib %s: %zu bytes became %lu and came back\n", zlibVersion(),
         sizeof input, packed_size);
  return 0;
}
