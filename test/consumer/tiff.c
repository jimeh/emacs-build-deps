#include <stdio.h>
#include <tiffio.h>

enum { SIZE = 16 };

/* fixture.tiff is 16 by 16 pixels of 8-bit RGB, compressed with Deflate after a
   horizontal predictor. These are its colours. */
static uint32_t expected(uint32_t x, uint32_t y) {
  return x * 16 | y * 16 << 8 | x * y << 16 | 0xffu << 24;
}

int main(int argc, char **argv) {
  uint32_t width = 0, height = 0;
  uint32_t pixels[SIZE * SIZE];

  if (argc != 2) return 2;
  /* The first one needs libjpeg, and the second one zlib. */
  if (!TIFFIsCODECConfigured(COMPRESSION_JPEG) ||
      !TIFFIsCODECConfigured(COMPRESSION_ADOBE_DEFLATE)) {
    fprintf(stderr, "a codec is missing\n");
    return 1;
  }
  TIFF *file = TIFFOpen(argv[1], "r");
  if (!file) return 1;
  TIFFGetField(file, TIFFTAG_IMAGEWIDTH, &width);
  TIFFGetField(file, TIFFTAG_IMAGELENGTH, &height);
  if (width != SIZE || height != SIZE) {
    fprintf(stderr, "the size is %u by %u\n", width, height);
    return 1;
  }
  if (!TIFFReadRGBAImage(file, width, height, pixels, 1)) return 1;
  for (uint32_t y = 0; y < SIZE; y++) {
    for (uint32_t x = 0; x < SIZE; x++) {
      /* The first row of the result is the lowest one. */
      uint32_t got = pixels[(SIZE - 1 - y) * SIZE + x], want = expected(x, y);
      if (got != want) {
        fprintf(stderr, "pixel %u,%u is %08x, not %08x\n", x, y, got, want);
        return 1;
      }
    }
  }
  TIFFClose(file);
  printf("libtiff %d: all pixels are right\n", TIFFLIB_VERSION);
  return 0;
}
