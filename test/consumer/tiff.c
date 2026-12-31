#include <stdio.h>
#include <string.h>
#include <tiffio.h>

enum { SIZE = 16 };

/* fixture.tiff is 16 by 16 pixels of 8-bit RGB, compressed with Deflate after a
   horizontal predictor. These are its colours. */
static uint32_t expected(uint32_t x, uint32_t y) {
  return x * 16 | y * 16 << 8 | x * y << 16 | 0xffu << 24;
}

/* Except for the first one, each of these needs another library. */
static const struct {
  const char *name;
  uint16_t compression;
} codecs[] = {
    {"LZW", COMPRESSION_LZW},   {"Deflate", COMPRESSION_ADOBE_DEFLATE}, {"LERC", COMPRESSION_LERC},
    {"LZMA2", COMPRESSION_LZMA}, {"WebP", COMPRESSION_WEBP},             {"ZSTD", COMPRESSION_ZSTD},
};

/* Writes a picture without loss to the file NAME, and reads it again. */
static int check_codec(const char *name, const char *codec, uint16_t compression) {
  uint8_t want[SIZE * SIZE * 3], got[sizeof want];
  for (uint32_t i = 0; i < SIZE * SIZE; i++) {
    uint32_t pixel = expected(i % SIZE, i / SIZE);
    for (int c = 0; c < 3; c++) want[i * 3 + c] = (uint8_t)(pixel >> 8 * c);
  }
  TIFF *file = TIFFOpen(name, "w");
  if (!file) return 1;
  TIFFSetField(file, TIFFTAG_IMAGEWIDTH, SIZE);
  TIFFSetField(file, TIFFTAG_IMAGELENGTH, SIZE);
  TIFFSetField(file, TIFFTAG_ROWSPERSTRIP, SIZE);
  TIFFSetField(file, TIFFTAG_BITSPERSAMPLE, 8);
  TIFFSetField(file, TIFFTAG_SAMPLESPERPIXEL, 3);
  TIFFSetField(file, TIFFTAG_PLANARCONFIG, PLANARCONFIG_CONTIG);
  TIFFSetField(file, TIFFTAG_PHOTOMETRIC, PHOTOMETRIC_RGB);
  int written = TIFFSetField(file, TIFFTAG_COMPRESSION, compression);
  if (compression == COMPRESSION_WEBP) TIFFSetField(file, TIFFTAG_WEBP_LOSSLESS, 1);
  written = written && TIFFWriteEncodedStrip(file, 0, want, sizeof want) == sizeof want;
  TIFFClose(file);

  uint16_t found = 0;
  file = written ? TIFFOpen(name, "r") : NULL;
  if (!file || !TIFFGetField(file, TIFFTAG_COMPRESSION, &found) || found != compression ||
      TIFFReadEncodedStrip(file, 0, got, sizeof got) != sizeof got ||
      memcmp(got, want, sizeof want) != 0) {
    fprintf(stderr, "a picture with %s did not come back\n", codec);
    return 1;
  }
  TIFFClose(file);
  return 0;
}

int main(int argc, char **argv) {
  uint32_t width = 0, height = 0;
  uint32_t pixels[SIZE * SIZE];

  if (argc != 3) return 2;
  if (!TIFFIsCODECConfigured(COMPRESSION_JPEG)) {
    fprintf(stderr, "the codec for JPEG is missing\n");
    return 1;
  }
  for (size_t i = 0; i < sizeof codecs / sizeof *codecs; i++) {
    if (check_codec(argv[2], codecs[i].name, codecs[i].compression)) return 1;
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
  printf("libtiff %d: all pixels and codecs are right\n", TIFFLIB_VERSION);
  return 0;
}
