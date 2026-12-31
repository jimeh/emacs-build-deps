#include <libxml/HTMLparser.h>
#include <libxml/catalog.h>
#include <libxml/parser.h>
#include <stdio.h>
#include <string.h>

/* A Russian word in KOI8-R, which libxml2 can only read with iconv, and in UTF-8. */
#define KOI8 "\xf0\xd2\xc9\xd7\xc5\xd4"
#define UTF8 "\xd0\x9f\xd1\x80\xd0\xb8\xd0\xb2\xd0\xb5\xd1\x82"

/* Checks the text of the whole document, and frees it. */
static int check(const char *kind, xmlDocPtr document) {
  if (!document) {
    fprintf(stderr, "cannot parse %s\n", kind);
    return 1;
  }
  xmlChar *text = xmlNodeGetContent(xmlDocGetRootElement(document));
  int same = text && strcmp((const char *)text, UTF8) == 0;
  if (!same) fprintf(stderr, "the text in %s is %s\n", kind, text ? (const char *)text : "null");
  xmlFree(text);
  xmlFreeDoc(document);
  return !same;
}

/* The catalog NAME gives another address for this one. */
static int check_catalog(const char *name) {
  if (xmlLoadCatalog(name) != 0) {
    fprintf(stderr, "cannot load %s\n", name);
    return 1;
  }
  xmlChar *uri = xmlCatalogResolveSystem(BAD_CAST "http://example.com/a.dtd");
  int same = uri && strcmp((const char *)uri, "file:///local/a.dtd") == 0;
  if (!same) fprintf(stderr, "the catalog has %s\n", uri ? (const char *)uri : "nothing");
  xmlFree(uri);
  return !same;
}

int main(int argc, char **argv) {
  static const char xml[] = "<?xml version='1.0' encoding='KOI8-R'?><a><b>" KOI8 "</b></a>";
  /* The missing end tags are normal in HTML. */
  static const char html[] = "<!DOCTYPE html><html><body><p>" KOI8;

  if (argc != 2) return 2;
  LIBXML_TEST_VERSION
  if (!xmlHasFeature(XML_WITH_SCHEMATRON)) {
    fprintf(stderr, "the support for Schematron is missing\n");
    return 1;
  }
  if (check_catalog(argv[1])) return 1;
  if (check("XML", xmlReadMemory(xml, sizeof xml - 1, "a.xml", NULL, XML_PARSE_NONET))) return 1;
  if (check("HTML", htmlReadMemory(html, sizeof html - 1, "a.html", "KOI8-R", HTML_PARSE_NONET)))
    return 1;
  xmlCleanupParser();
  printf("libxml2 %s: the catalog, and the text in XML and HTML, are right\n", LIBXML_DOTTED_VERSION);
  return 0;
}
