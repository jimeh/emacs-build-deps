#include <stdio.h>
#include <stdlib.h>

#include <jpeglib.h>

enum { SIZE = 32, TOLERANCE = 6 };

/* fixture.jpg is 32 by 32 pixels with half of the colour resolution. These were the
   colours before the compression, which changes them a little. */
static void expected(int x, int y, int pixel[3]) {
  pixel[0] = x * 8;
  pixel[1] = y * 8;
  pixel[2] = 128;
}

int main(int argc, char **argv) {
  struct jpeg_decompress_struct decoder;
  struct jpeg_error_mgr errors;
  JSAMPLE row[SIZE * 3];
  JSAMPROW rows[] = {row};

  if (argc != 2) return 2;
  FILE *file = fopen(argv[1], "rb");
  if (!file) {
    perror(argv[1]);
    return 1;
  }
  /* The default is to print an error, and to exit with status 1. */
  decoder.err = jpeg_std_error(&errors);
  jpeg_create_decompress(&decoder);
  jpeg_stdio_src(&decoder, file);
  jpeg_read_header(&decoder, TRUE);
  decoder.out_color_space = JCS_RGB;
  jpeg_start_decompress(&decoder);
  if (decoder.output_width != SIZE || decoder.output_height != SIZE) {
    fprintf(stderr, "the size is %u by %u\n", decoder.output_width, decoder.output_height);
    return 1;
  }
  for (int y = 0; y < SIZE; y++) {
    if (jpeg_read_scanlines(&decoder, rows, 1) != 1) {
      fprintf(stderr, "row %d is missing\n", y);
      return 1;
    }
    for (int x = 0; x < SIZE; x++) {
      int want[3];
      expected(x, y, want);
      for (int c = 0; c < 3; c++) {
        int got = row[x * 3 + c];
        if (abs(got - want[c]) > TOLERANCE) {
          fprintf(stderr, "pixel %d,%d channel %d is %d, not %d\n", x, y, c, got, want[c]);
          return 1;
        }
      }
    }
  }
  jpeg_finish_decompress(&decoder);
  if (errors.num_warnings != 0) {
    fprintf(stderr, "there were %ld warnings\n", errors.num_warnings);
    return 1;
  }
  jpeg_destroy_decompress(&decoder);
  fclose(file);
  printf("libjpeg %d: all pixels are right\n", JPEG_LIB_VERSION);
  return 0;
}
