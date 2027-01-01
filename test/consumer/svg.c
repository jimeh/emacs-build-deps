#include <librsvg/rsvg.h>
#include <pango/pangocairo.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* The texts use the fonts of macOS. SEPARATE is for letters that have to join: the same text with a
   character between them that prevents it. */
static const struct text {
  const char *what;
  int left, baseline;
  const char *attributes, *text, *separate;
} texts[] = {
    {"Latin", 0, 144, "font-family='serif'", "Latin ffi", NULL},
    {"Greek", 120, 144, "font-weight='bold'", "Ελληνικά", NULL},
    {"Cyrillic", 0, 174, "", "Привет", NULL},
    {"Arabic", 120, 174, "direction='rtl' text-anchor='end'", "مرحبا", "م\u200cر\u200cح\u200cب\u200cا"},
    {"Hebrew", 0, 204, "", "שלום", NULL},
    {"Thai", 120, 204, "", "สวัสดี น้ำ", NULL},
    {"Devanagari", 0, 234, "", "नमस्ते", "नमस्\u200cते"},
    {"Chinese", 120, 234, "", "中文", NULL},
    {"Korean", 0, 264, "", "한국어", NULL},
    {"Japanese", 120, 264, "", "ひら カナ", NULL},
    {"Emoji", 0, 294, "", "😀 🎉", NULL},
};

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

/* Draws the SVG in the same way as Emacs. FILE says where its other files are. */
static GdkPixbuf *draw(const char *svg, GFile *file) {
  GError *error = NULL;
  GdkPixbuf *picture = NULL;
  gdouble width = 0, height = 0;
  GInputStream *stream = g_memory_input_stream_new_from_data(svg, strlen(svg), NULL);
  RsvgHandle *handle =
      rsvg_handle_new_from_stream_sync(stream, file, RSVG_HANDLE_FLAGS_NONE, NULL, &error);
  if (handle) {
    rsvg_handle_set_dpi_x_y(handle, 96, 96);
    picture = rsvg_handle_get_pixbuf_and_error(handle, &error);
  }
  if (!picture) {
    fprintf(stderr, "cannot draw the picture: %s\n", error ? error->message : "no error");
    exit(1);
  }
  if (!rsvg_handle_get_intrinsic_size_in_pixels(handle, &width, &height) || width != 240 ||
      height != 310 || gdk_pixbuf_get_width(picture) != 240 ||
      gdk_pixbuf_get_height(picture) != 310 || gdk_pixbuf_get_n_channels(picture) != 4) {
    fprintf(stderr, "the picture is %g by %g\n", width, height);
    exit(1);
  }
  g_object_unref(handle);
  g_object_unref(stream);
  return picture;
}

/* Returns how many letters of the text no font of this Mac has. */
static int count_missing(PangoLayout *layout, const char *text) {
  pango_layout_set_text(layout, text, -1);
  return pango_layout_get_unknown_glyphs_count(layout);
}

/* Adds the texts to the picture. If SEPARATE is not 0, some have a character between their letters that
   prevents that they join. */
static char *add_texts(const char *svg, int separate) {
  GString *result = g_string_new_len(svg, g_strrstr(svg, "</svg>") - svg);
  g_string_append(result, "<g font-size=\"24\">");
  for (size_t i = 0; i < G_N_ELEMENTS(texts); i++)
    g_string_append_printf(
        result, "<text x=\"%d\" y=\"%d\" %s>%s</text>", texts[i].left, texts[i].baseline,
        texts[i].attributes, separate && texts[i].separate ? texts[i].separate : texts[i].text);
  g_string_append(result, "</g></svg>");
  return g_string_free(result, FALSE);
}

/* Checks that the picture has this text, and that its letters join if SEPARATED has to differ. */
static int check_text(GdkPixbuf *picture, GdkPixbuf *separated, const struct text *text) {
  int ink = 0, different = 0;
  for (int y = text->baseline - 18; y < text->baseline; y++) {
    for (int x = text->left; x < text->left + 112; x++) {
      int offset = y * gdk_pixbuf_get_rowstride(picture) + x * 4 + 3;
      int opacity = gdk_pixbuf_read_pixels(picture)[offset];
      ink += opacity >= 128;
      different += opacity != gdk_pixbuf_read_pixels(separated)[offset];
    }
  }
  if (ink <= 100) fprintf(stderr, "%s: only %d pixels have ink\n", text->what, ink);
  if (text->separate && !different) fprintf(stderr, "%s: the letters do not join\n", text->what);
  return ink <= 100 || (text->separate && !different);
}

/* Draws the picture NAME with the texts, and writes it to COPY for a person to see. */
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
  GError *error = NULL;
  char *shapes = NULL;
  int failed = 0;

  if (argc != 3) return 2;
  GFile *file = g_file_new_for_path(argv[1]);
  if (!g_file_load_contents(file, NULL, &shapes, NULL, NULL, &error)) {
    fprintf(stderr, "cannot read %s: %s\n", argv[1], error->message);
    return 1;
  }
  char *svg = add_texts(shapes, 0), *separated_svg = add_texts(shapes, 1);
  GdkPixbuf *picture = draw(svg, file), *separated = draw(separated_svg, file);
  if (!gdk_pixbuf_save(picture, argv[2], "png", &error, NULL)) {
    fprintf(stderr, "cannot write %s: %s\n", argv[2], error->message);
    return 1;
  }
  for (size_t i = 0; i < G_N_ELEMENTS(pixels); i++)
    failed |= check(picture, pixels[i].what, pixels[i].x, pixels[i].y, pixels[i].rgba);
  /* The picture only shows that something is there. It could be boxes instead of letters. */
  PangoContext *context = pango_font_map_create_context(pango_cairo_font_map_get_default());
  PangoLayout *layout = pango_layout_new(context);
  PangoFontDescription *font = pango_font_description_from_string("serif 24px");
  pango_layout_set_font_description(layout, font);
  if (count_missing(layout, "\u0378") != 1) {
    fprintf(stderr, "Pango does not report a character that no font has\n");
    failed = 1;
  }
  for (size_t i = 0; i < G_N_ELEMENTS(texts); i++) {
    int missing = count_missing(layout, texts[i].text);
    if (missing > 0) {
      fprintf(stderr, "%s: no font has %d of the letters\n", texts[i].what, missing);
      failed = 1;
    }
    failed |= check_text(picture, separated, &texts[i]);
  }
  pango_font_description_free(font);
  g_object_unref(layout);
  g_object_unref(context);
  /* The blur reaches over the right edge of its rectangle, which ends at 96. */
  const guchar *blurred =
      gdk_pixbuf_read_pixels(picture) + 56 * gdk_pixbuf_get_rowstride(picture) + 96 * 4;
  if (blurred[3] < 32 || blurred[3] > 224) {
    fprintf(stderr, "blur: the opacity beside the rectangle is %d\n", blurred[3]);
    failed = 1;
  }
  g_object_unref(separated);
  g_object_unref(picture);
  g_object_unref(file);
  g_free(separated_svg);
  g_free(svg);
  g_free(shapes);
  if (failed) return 1;
  printf("librsvg %u.%u.%u: the shapes, filters, pictures, and texts are right\n",
         rsvg_major_version, rsvg_minor_version, rsvg_micro_version);
  return 0;
}
