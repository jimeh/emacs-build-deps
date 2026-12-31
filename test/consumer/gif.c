#include <gif_lib.h>
#include <stdio.h>

enum { SIZE = 8, FRAMES = 2 };

/* fixture.gif has two frames of 8 by 8 pixels, with the colours black, red, green,
   and blue. The second frame is the first one, moved by one pixel. */
static const GifColorType colours[] = {{0, 0, 0}, {255, 0, 0}, {0, 255, 0}, {0, 0, 255}};
/* In hundredths of a second. */
static const int delays[FRAMES] = {10, 25};

int main(int argc, char **argv) {
  int error = 0;

  if (argc != 2) return 2;
  GifFileType *file = DGifOpenFileName(argv[1], &error);
  if (!file) {
    fprintf(stderr, "%s\n", GifErrorString(error));
    return 1;
  }
  if (DGifSlurp(file) != GIF_OK) {
    fprintf(stderr, "%s\n", GifErrorString(file->Error));
    return 1;
  }
  if (file->SWidth != SIZE || file->SHeight != SIZE || file->ImageCount != FRAMES) {
    fprintf(stderr, "there are %d frames of %d by %d\n", file->ImageCount, file->SWidth,
            file->SHeight);
    return 1;
  }
  for (int f = 0; f < FRAMES; f++) {
    GraphicsControlBlock control;
    if (DGifSavedExtensionToGCB(file, f, &control) != GIF_OK ||
        control.DelayTime != delays[f]) {
      fprintf(stderr, "frame %d does not have the delay %d\n", f, delays[f]);
      return 1;
    }
    for (int i = 0; i < SIZE * SIZE; i++) {
      GifColorType got = file->SColorMap->Colors[file->SavedImages[f].RasterBits[i]];
      GifColorType want = colours[(i % SIZE + i / SIZE + f) % 4];
      if (got.Red != want.Red || got.Green != want.Green || got.Blue != want.Blue) {
        fprintf(stderr, "pixel %d,%d of frame %d is wrong\n", i % SIZE, i / SIZE, f);
        return 1;
      }
    }
  }
  DGifCloseFile(file, &error);
  printf("giflib %d.%d.%d: both frames are right\n", GIFLIB_MAJOR, GIFLIB_MINOR,
         GIFLIB_RELEASE);
  return 0;
}
