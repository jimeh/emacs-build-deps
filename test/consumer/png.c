#include <png.h>
#include <stdio.h>
#include <string.h>

/* fixture.png is 16 by 16 pixels of 8-bit RGBA, and its rows use all five
   filters. These are its colours. */
static void expected(unsigned x, unsigned y, png_byte pixel[4]) {
  pixel[0] = (png_byte)(x * 16);
  pixel[1] = (png_byte)(y * 16);
  pixel[2] = (png_byte)(x * y);
  pixel[3] = (png_byte)(255 - x);
}

/* fixture-animated.png has the same size, and two frames. The first one has the colours
   above. In the second one, red goes from right to left. */
static int check_animation(const char *name) {
  static const png_uint_16 delays[] = {100, 250};
  png_uint_32 frames = 0, plays, width, height, left, top;
  png_uint_16 delay, scale;
  png_byte dispose, blend, pixels[16][16 * 4];
  png_bytep rows[16];
  for (int y = 0; y < 16; y++) rows[y] = pixels[y];

  FILE *file = fopen(name, "rb");
  if (!file) {
    perror(name);
    return 1;
  }
  /* The default is to print an error, and to end the program with status 1 or a signal. */
  png_structp png = png_create_read_struct(PNG_LIBPNG_VER_STRING, NULL, NULL, NULL);
  png_infop info = png_create_info_struct(png);
  if (setjmp(png_jmpbuf(png))) return 1;
  png_init_io(png, file);
  png_read_info(png, info);
  if (!png_get_acTL(png, info, &frames, &plays) || frames != 2) {
    fprintf(stderr, "the animation has %u frames\n", frames);
    return 1;
  }
  for (unsigned f = 0; f < frames; f++) {
    png_read_frame_head(png, info);
    if (!png_get_next_frame_fcTL(png, info, &width, &height, &left, &top, &delay, &scale,
                                 &dispose, &blend)) {
      fprintf(stderr, "frame %u has no header\n", f);
      return 1;
    }
    if (width != 16 || height != 16 || delay != delays[f] || scale != 1000) {
      fprintf(stderr, "frame %u is %u by %u for %u/%u seconds\n", f, width, height, delay, scale);
      return 1;
    }
    png_read_image(png, rows);
    for (unsigned i = 0; i < 16 * 16; i++) {
      png_byte want[4];
      expected(i % 16, i / 16, want);
      if (f == 1) want[0] = (png_byte)(255 - want[0]);
      if (memcmp(pixels[i / 16] + i % 16 * 4, want, 4) != 0) {
        fprintf(stderr, "pixel %u,%u of frame %u is wrong\n", i % 16, i / 16, f);
        return 1;
      }
    }
  }
  png_read_end(png, info);
  png_destroy_read_struct(&png, &info, NULL);
  fclose(file);
  return 0;
}

int main(int argc, char **argv) {
  png_image image = {.version = PNG_IMAGE_VERSION};
  png_byte pixels[16 * 16 * 4];

  if (argc != 3) return 2;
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
  if (check_animation(argv[2])) return 1;
  printf("libpng %s: all pixels and frames are right\n", png_get_libpng_ver(NULL));
  return 0;
}
