/* Makes a CA and a certificate, and connects a client and a server in this process. The
   client must accept only the right name, and only a CA that it trusts. */

#include <fcntl.h>
#include <gnutls/gnutls.h>
#include <gnutls/x509.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

/* The name in the certificate, and as a user writes it. GnuTLS needs libidn2 for this. */
#define ENCODED_NAME "xn--bcher-kva.test"
#define NAME "b\xc3\xbc" "cher.test"
#define MESSAGE "hello"

static gnutls_x509_privkey_t ca_key, server_key;
static gnutls_x509_crt_t ca, server_certificate;

/* Stops the program if a function of GnuTLS failed. */
static void check(const char *what, int result) {
  if (result >= 0) return;
  fprintf(stderr, "%s: %s\n", what, gnutls_strerror(result));
  exit(1);
}

static void make_key(gnutls_x509_privkey_t *key) {
  check("init key", gnutls_x509_privkey_init(key));
  check("make key", gnutls_x509_privkey_generate(
                        *key, GNUTLS_PK_ECDSA,
                        GNUTLS_CURVE_TO_BITS(GNUTLS_ECC_CURVE_SECP256R1), 0));
}

static void start_certificate(gnutls_x509_crt_t *certificate, gnutls_x509_privkey_t key,
                              const char *name, unsigned char serial) {
  time_t now = time(NULL);
  check("init certificate", gnutls_x509_crt_init(certificate));
  check("version", gnutls_x509_crt_set_version(*certificate, 3));
  check("serial", gnutls_x509_crt_set_serial(*certificate, &serial, 1));
  check("start", gnutls_x509_crt_set_activation_time(*certificate, now - 60));
  check("end", gnutls_x509_crt_set_expiration_time(*certificate, now + 3600));
  check("name", gnutls_x509_crt_set_dn_by_oid(*certificate, GNUTLS_OID_X520_COMMON_NAME, 0, name,
                                              (unsigned)strlen(name)));
  check("key", gnutls_x509_crt_set_key(*certificate, key));
}

static void make_certificates(void) {
  make_key(&ca_key);
  start_certificate(&ca, ca_key, "Test CA", 1);
  check("CA", gnutls_x509_crt_set_basic_constraints(ca, 1, -1));
  check("CA usage", gnutls_x509_crt_set_key_usage(ca, GNUTLS_KEY_KEY_CERT_SIGN));
  check("sign CA", gnutls_x509_crt_sign2(ca, ca, ca_key, GNUTLS_DIG_SHA256, 0));

  make_key(&server_key);
  start_certificate(&server_certificate, server_key, "server", 2);
  check("host name", gnutls_x509_crt_set_subject_alt_name(server_certificate, GNUTLS_SAN_DNSNAME,
                                                          ENCODED_NAME, strlen(ENCODED_NAME), 0));
  check("server usage",
        gnutls_x509_crt_set_key_usage(server_certificate, GNUTLS_KEY_DIGITAL_SIGNATURE));
  check("sign server",
        gnutls_x509_crt_sign2(server_certificate, ca, ca_key, GNUTLS_DIG_SHA256, 0));
}

static gnutls_session_t start_session(unsigned flags, gnutls_certificate_credentials_t credentials,
                                      int socket) {
  gnutls_session_t session;
  check("init session", gnutls_init(&session, flags | GNUTLS_NONBLOCK));
  check("priority", gnutls_set_default_priority(session));
  check("credentials", gnutls_credentials_set(session, GNUTLS_CRD_CERTIFICATE, credentials));
  gnutls_transport_set_int(session, socket);
  return session;
}

/* Sends a message from one session to the other. */
static void send_message(gnutls_session_t from, gnutls_session_t to) {
  char buffer[sizeof MESSAGE] = "";
  ssize_t size;
  check("send", (int)gnutls_record_send(from, MESSAGE, sizeof MESSAGE));
  /* The first record can be a session ticket, and not data. */
  for (int i = 0; i < 10; i++) {
    size = gnutls_record_recv(to, buffer, sizeof buffer);
    if (size != GNUTLS_E_AGAIN) break;
  }
  check("receive", (int)size);
  if (size != sizeof MESSAGE || memcmp(buffer, MESSAGE, sizeof MESSAGE) != 0) {
    fprintf(stderr, "the message changed on its way\n");
    exit(1);
  }
}

/* Connects to the server as NAME, and expects this result of the verification. */
static int connect_to(const char *what, const char *name, int trust_ca, unsigned expected) {
  gnutls_certificate_credentials_t trusted, own;
  int sockets[2];

  check("credentials", gnutls_certificate_allocate_credentials(&trusted));
  check("credentials", gnutls_certificate_allocate_credentials(&own));
  if (trust_ca) check("trust", gnutls_certificate_set_x509_trust(trusted, &ca, 1));
  check("own certificate",
        gnutls_certificate_set_x509_key(own, &server_certificate, 1, server_key));
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, sockets) != 0 ||
      fcntl(sockets[0], F_SETFL, O_NONBLOCK) != 0 || fcntl(sockets[1], F_SETFL, O_NONBLOCK) != 0) {
    perror("sockets");
    return 1;
  }
  gnutls_session_t client = start_session(GNUTLS_CLIENT, trusted, sockets[0]);
  gnutls_session_t server = start_session(GNUTLS_SERVER, own, sockets[1]);
  gnutls_session_set_verify_cert(client, name, 0);

  /* Each side continues with what the other one sent before. */
  int client_result = GNUTLS_E_AGAIN, server_result = GNUTLS_E_AGAIN;
  for (int i = 0; i < 100 && (client_result != 0 || server_result != 0); i++) {
    if (client_result != 0) client_result = gnutls_handshake(client);
    if (client_result < 0 && gnutls_error_is_fatal(client_result)) break;
    if (server_result != 0) server_result = gnutls_handshake(server);
    if (server_result < 0 && gnutls_error_is_fatal(server_result)) break;
  }

  unsigned status = gnutls_session_get_verify_cert_status(client);
  int expected_result = expected ? GNUTLS_E_CERTIFICATE_VERIFICATION_ERROR : 0;
  if (client_result != expected_result || status != expected ||
      (expected == 0 && server_result != 0)) {
    fprintf(stderr, "%s: the client has \"%s\" with the status %#x instead of %#x, the server \"%s\"\n",
            what, gnutls_strerror(client_result), status, expected, gnutls_strerror(server_result));
    return 1;
  }
  if (expected == 0) {
    send_message(client, server);
    send_message(server, client);
  }
  gnutls_deinit(client);
  gnutls_deinit(server);
  gnutls_certificate_free_credentials(trusted);
  gnutls_certificate_free_credentials(own);
  close(sockets[0]);
  close(sockets[1]);
  return 0;
}

int main(void) {
  gnutls_certificate_credentials_t credentials;

  if (!gnutls_check_version(GNUTLS_VERSION)) {
    fprintf(stderr, "GnuTLS is %s, but gnutls.h is %s\n", gnutls_check_version(NULL),
            GNUTLS_VERSION);
    return 1;
  }
  make_certificates();
  if (connect_to("the right name", NAME, 1, 0) ||
      connect_to("an unknown CA", NAME, 0, GNUTLS_CERT_INVALID | GNUTLS_CERT_SIGNER_NOT_FOUND) ||
      connect_to("another name", "other.test", 1,
                 GNUTLS_CERT_INVALID | GNUTLS_CERT_UNEXPECTED_OWNER))
    return 1;

  /* The certificates of macOS. A module of p11-kit on this Mac could add more. */
  check("credentials", gnutls_certificate_allocate_credentials(&credentials));
  int in_file = gnutls_certificate_set_x509_trust_file(credentials, "/etc/ssl/cert.pem",
                                                       GNUTLS_X509_FMT_PEM);
  check("trust file", in_file);
  gnutls_certificate_free_credentials(credentials);
  check("credentials", gnutls_certificate_allocate_credentials(&credentials));
  int count = gnutls_certificate_set_x509_system_trust(credentials);
  check("system trust", count);
  if (count == 0 || count < in_file) {
    fprintf(stderr, "GnuTLS found %d certificates of the system instead of %d\n", count, in_file);
    return 1;
  }
  gnutls_certificate_free_credentials(credentials);
  printf("GnuTLS %s: one connection was right, two were rejected, and macOS has %d CAs\n",
         gnutls_check_version(NULL), count);
  return 0;
}
