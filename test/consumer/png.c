#include <png.h>
#include <stdio.h>

/* fixture.png is 16 by 16 pixels of 8-bit RGBA, and its rows use all five
   filters. These are its colours. */
static void expected(unsigned x, unsigned y, png_byte pixel[4]) {
  pixel[0] = (png_byte)(x * 16);
  pixel[1] = (png_byte)(y * 16);
  pixel[2] = (png_byte)(x * y);
  pixel[3] = (png_byte)(255 - x);
}

int main(int argc, char **argv) {
  png_image image = {.version = PNG_IMAGE_VERSION};
  png_byte pixels[16 * 16 * 4];

  if (argc != 2) return 2;
  if (!png_image_begin_read_from_file(&image, argv[1])) {
    fprintf(stderr, "%s\n", image.message);
    return 1;
  }
  if (image.width != 16 || image.height != 16) {
    fprintf(stderr, "the size is %u by %u\n", image.width, image.height);
    return 1;
  }
  image.format = PNG_FORMAT_RGBA;
  if (!png_image_finish_read(&image, NULL, pixels, 0, NULL)) {
    fprintf(stderr, "%s\n", image.message);
    return 1;
  }
  for (unsigned i = 0; i < 16 * 16; i++) {
    png_byte want[4];
    const png_byte *got = pixels + i * 4;
    expected(i % 16, i / 16, want);
    for (unsigned c = 0; c < 4; c++) {
      if (got[c] != want[c]) {
        fprintf(stderr, "pixel %u,%u channel %u is %u, not %u\n", i % 16,
                i / 16, c, got[c], want[c]);
        return 1;
      }
    }
  }
  printf("libpng %s: all pixels are right\n", png_get_libpng_ver(NULL));
  return 0;
}
