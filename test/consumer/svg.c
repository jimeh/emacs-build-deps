#include <librsvg/rsvg.h>
#include <stdio.h>
#include <string.h>

/* Checks the pixel at X,Y of the picture. Lossy formats and gradients can be off by a bit. */
static int check(GdkPixbuf *picture, const char *what, int x, int y, guint32 rgba) {
  const guchar *pixel = gdk_pixbuf_read_pixels(picture) + y * gdk_pixbuf_get_rowstride(picture) +
                        x * gdk_pixbuf_get_n_channels(picture);
  for (int i = 0; i < 4; i++) {
    int want = rgba >> (24 - 8 * i) & 0xff;
    if (ABS(pixel[i] - want) > 8) {
      fprintf(stderr, "%s: the pixel at %d,%d is #%02x%02x%02x%02x instead of #%08x\n", what, x, y,
              pixel[0], pixel[1], pixel[2], pixel[3], rgba);
      return 1;
    }
  }
  return 0;
}

/* Checks that there is text in this part of the picture. */
static int check_text(GdkPixbuf *picture, const char *what, int left, int baseline) {
  int ink = 0;
  for (int y = baseline - 18; y < baseline; y++) {
    for (int x = left; x < left + 112; x++) {
      const guchar *pixel = gdk_pixbuf_read_pixels(picture) +
                            y * gdk_pixbuf_get_rowstride(picture) +
                            x * gdk_pixbuf_get_n_channels(picture);
      ink += pixel[3] >= 128;
    }
  }
  if (ink > 100) return 0;
  fprintf(stderr, "%s: only %d pixels have ink\n", what, ink);
  return 1;
}

/* Draws the picture NAME in the same way as Emacs, and writes it to COPY for a person to see. */
int main(int argc, char **argv) {
  static const struct {
    const char *what;
    int x, y;
    guint32 rgba;
  } pixels[] = {
      {"style sheet", 16, 16, 0x663399ff},
      {"linear gradient", 56, 16, 0x808080ff},
      {"center of the radial gradient", 96, 16, 0x08f708ff},
      {"corner of the radial gradient", 80, 0, 0x0000ffff},
      {"inside of the clip path", 136, 16, 0xff0000ff},
      {"outside of the clip path", 121, 1, 0x00000000},
      {"mask", 176, 16, 0xff000080},
      {"flood", 16, 56, 0x204060ff},
      {"color matrix", 56, 56, 0x00ff80ff},
      {"light", 136, 56, 0xc08040ff},
      {"PNG, left", 8, 96, 0xff8000ff},
      {"PNG, right", 24, 96, 0x2040c0ff},
      {"JPEG, left", 48, 96, 0xff8000ff},
      {"JPEG, right", 64, 96, 0x2040c0ff},
      {"GIF, left", 88, 96, 0xff8000ff},
      {"GIF, right", 104, 96, 0x2040c0ff},
      {"WebP, left", 128, 96, 0xff8000ff},
      {"WebP, right", 144, 96, 0x2040c0ff},
      {"AVIF, left", 168, 96, 0xff8000ff},
      {"AVIF, right", 184, 96, 0x2040c0ff},
      {"PNG in another file", 216, 96, 0x808040f7},
  };
  static const struct {
    const char *what;
    int left, baseline;
  } texts[] = {
      {"Latin", 0, 144},      {"Greek", 120, 144},   {"Cyrillic", 0, 174}, {"Arabic", 120, 174},
      {"Hebrew", 0, 204},     {"Thai", 120, 204},    {"Devanagari", 0, 234},
      {"Chinese", 120, 234},  {"Korean", 0, 264},    {"Emoji", 120, 264},
  };
  GError *error = NULL;
  GdkPixbuf *picture = NULL;
  gdouble width = 0, height = 0;
  int failed = 0;

  if (argc != 3) return 2;
  GFile *file = g_file_new_for_path(argv[1]);
  GInputStream *stream = G_INPUT_STREAM(g_file_read(file, NULL, &error));
  RsvgHandle *handle = NULL;
  if (stream)
    handle = rsvg_handle_new_from_stream_sync(stream, file, RSVG_HANDLE_FLAGS_NONE, NULL, &error);
  if (handle) {
    rsvg_handle_set_dpi_x_y(handle, 96, 96);
    picture = rsvg_handle_get_pixbuf_and_error(handle, &error);
  }
  if (!picture) {
    fprintf(stderr, "cannot draw %s: %s\n", argv[1], error ? error->message : "no error");
    return 1;
  }
  if (!rsvg_handle_get_intrinsic_size_in_pixels(handle, &width, &height) || width != 240 ||
      height != 280 || gdk_pixbuf_get_width(picture) != 240 ||
      gdk_pixbuf_get_height(picture) != 280 || gdk_pixbuf_get_n_channels(picture) != 4) {
    fprintf(stderr, "the picture is %g by %g\n", width, height);
    return 1;
  }
  if (!gdk_pixbuf_save(picture, argv[2], "png", &error, NULL)) {
    fprintf(stderr, "cannot write %s: %s\n", argv[2], error->message);
    return 1;
  }
  for (size_t i = 0; i < G_N_ELEMENTS(pixels); i++)
    failed |= check(picture, pixels[i].what, pixels[i].x, pixels[i].y, pixels[i].rgba);
  for (size_t i = 0; i < G_N_ELEMENTS(texts); i++)
    failed |= check_text(picture, texts[i].what, texts[i].left, texts[i].baseline);
  /* The blur reaches over the right edge of its rectangle, which ends at 96. */
  const guchar *blurred =
      gdk_pixbuf_read_pixels(picture) + 56 * gdk_pixbuf_get_rowstride(picture) + 96 * 4;
  if (blurred[3] < 32 || blurred[3] > 224) {
    fprintf(stderr, "blur: the opacity beside the rectangle is %d\n", blurred[3]);
    failed = 1;
  }
  g_object_unref(picture);
  g_object_unref(handle);
  g_object_unref(stream);
  g_object_unref(file);
  if (failed) return 1;
  printf("librsvg %u.%u.%u: the shapes, filters, pictures, and texts are right\n",
         rsvg_major_version, rsvg_minor_version, rsvg_micro_version);
  return 0;
}
