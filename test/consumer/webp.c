#include <stdio.h>
#include <webp/decode.h>
#include <webp/demux.h>

enum { SIZE = 16, FRAMES = 2 };

/* fixture.webp has two lossless frames of 16 by 16 pixels. These are their colours,
   and the times in milliseconds when they end. */
static void expected(int frame, int x, int y, uint8_t pixel[4]) {
  pixel[0] = (uint8_t)(frame == 0 ? x * 16 : 255 - x * 16);
  pixel[1] = (uint8_t)(y * 16);
  pixel[2] = (uint8_t)(x * y);
  pixel[3] = 255;
}
static const int times[FRAMES] = {100, 350};

int main(int argc, char **argv) {
  static uint8_t content[4096];
  WebPAnimDecoderOptions options;
  int width = 0, height = 0, frames = 0;

  if (argc != 2) return 2;
  FILE *file = fopen(argv[1], "rb");
  if (!file) {
    perror(argv[1]);
    return 1;
  }
  WebPData data = {content, fread(content, 1, sizeof content, file)};
  fclose(file);

  if (!WebPGetInfo(data.bytes, data.size, &width, &height) || width != SIZE || height != SIZE) {
    fprintf(stderr, "the size is %d by %d\n", width, height);
    return 1;
  }
  WebPAnimDecoderOptionsInit(&options);
  WebPAnimDecoder *decoder = WebPAnimDecoderNew(&data, &options);
  if (!decoder) {
    fprintf(stderr, "cannot decode the animation\n");
    return 1;
  }
  while (WebPAnimDecoderHasMoreFrames(decoder)) {
    uint8_t *pixels;
    int time;
    if (!WebPAnimDecoderGetNext(decoder, &pixels, &time)) {
      fprintf(stderr, "cannot decode frame %d\n", frames);
      return 1;
    }
    if (frames == FRAMES || time != times[frames]) {
      fprintf(stderr, "frame %d ends at %d\n", frames, time);
      return 1;
    }
    for (int i = 0; i < SIZE * SIZE; i++) {
      uint8_t want[4];
      expected(frames, i % SIZE, i / SIZE, want);
      for (int c = 0; c < 4; c++) {
        if (pixels[i * 4 + c] != want[c]) {
          fprintf(stderr, "pixel %d,%d channel %d of frame %d is %d, not %d\n", i % SIZE,
                  i / SIZE, c, frames, pixels[i * 4 + c], want[c]);
          return 1;
        }
      }
    }
    frames++;
  }
  if (frames != FRAMES) {
    fprintf(stderr, "there are %d frames\n", frames);
    return 1;
  }
  WebPAnimDecoderDelete(decoder);
  printf("libwebp %x: both frames are right\n", (unsigned)WebPGetDecoderVersion());
  return 0;
}
