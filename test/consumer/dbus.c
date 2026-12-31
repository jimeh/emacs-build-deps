/* Usage: dbus SOCKET ADDRESS [DIRECTORY]

   Starts a small bus on SOCKET in another process, connects to the session bus, and calls a
   method there. ADDRESS is the value of DBUS_SESSION_BUS_ADDRESS. If it is empty, the
   library must find the bus itself. DIRECTORY comes first in PATH. */

#include <dbus/dbus.h>
#include <limits.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <unistd.h>

#define SECONDS 20
#define SERVICE "org.example.Test"
#define PATH_OF_OBJECT "/org/example/Test"
#define QUESTION "Gr\xc3\xbc\xc3\x9f" "e"
#define ANSWER "an answer to " QUESTION

/* Stops the program if a function of D-Bus failed. */
static void check(const char *what, int succeeded, DBusError *error) {
  if (succeeded) return;
  fprintf(stderr, "%s: %s\n", what, error && dbus_error_is_set(error) ? error->message : "failed");
  exit(1);
}

/* The files that the bus waits for. */
static DBusWatch *watches[16];

static dbus_bool_t add_watch(DBusWatch *watch, void *data) {
  (void)data;
  for (size_t i = 0; i < sizeof watches / sizeof *watches; i++)
    if (!watches[i]) {
      watches[i] = watch;
      return TRUE;
    }
  return FALSE;
}

static void remove_watch(DBusWatch *watch, void *data) {
  (void)data;
  for (size_t i = 0; i < sizeof watches / sizeof *watches; i++)
    if (watches[i] == watch) watches[i] = NULL;
}

/* Answers the first message of every client, which asks for its name, and the question. */
static DBusHandlerResult answer(DBusConnection *connection, DBusMessage *message, void *data) {
  const char *text = NULL, *question = "";
  (void)data;
  if (dbus_message_is_method_call(message, DBUS_INTERFACE_DBUS, "Hello")) {
    text = ":1.1";
  } else if (dbus_message_is_method_call(message, SERVICE, "Ask") &&
             dbus_message_get_args(message, NULL, DBUS_TYPE_STRING, &question,
                                   DBUS_TYPE_INVALID) &&
             strcmp(question, QUESTION) == 0) {
    text = ANSWER;
  }
  if (!text) return DBUS_HANDLER_RESULT_NOT_YET_HANDLED;
  DBusMessage *reply = dbus_message_new_method_return(message);
  check("reply",
        reply && dbus_message_append_args(reply, DBUS_TYPE_STRING, &text, DBUS_TYPE_INVALID) &&
            dbus_connection_send(connection, reply, NULL),
        NULL);
  dbus_message_unref(reply);
  return DBUS_HANDLER_RESULT_HANDLED;
}

static DBusConnection *client;

static void accept_client(DBusServer *server, DBusConnection *connection, void *data) {
  (void)server;
  (void)data;
  client = dbus_connection_ref(connection);
  check("client",
        dbus_connection_set_watch_functions(connection, add_watch, remove_watch, NULL, NULL,
                                            NULL) &&
            dbus_connection_add_filter(connection, answer, NULL, NULL),
        NULL);
}

/* Listens on the address, tells it through READY, and works until it is killed. */
static void run_bus(const char *address, int ready) {
  DBusError error = DBUS_ERROR_INIT;
  DBusServer *server = dbus_server_listen(address, &error);
  check("listen", server != NULL, &error);
  dbus_server_set_new_connection_function(server, accept_client, NULL, NULL);
  check("server", dbus_server_set_watch_functions(server, add_watch, remove_watch, NULL, NULL, NULL),
        NULL);
  check("ready", write(ready, "", 1) == 1, NULL);
  for (;;) {
    struct pollfd files[sizeof watches / sizeof *watches];
    DBusWatch *waiting[sizeof watches / sizeof *watches];
    nfds_t count = 0;
    for (size_t i = 0; i < sizeof watches / sizeof *watches; i++) {
      if (!watches[i] || !dbus_watch_get_enabled(watches[i])) continue;
      unsigned flags = dbus_watch_get_flags(watches[i]);
      files[count].fd = dbus_watch_get_unix_fd(watches[i]);
      files[count].events = (short)((flags & DBUS_WATCH_READABLE ? POLLIN : 0) |
                                    (flags & DBUS_WATCH_WRITABLE ? POLLOUT : 0));
      waiting[count++] = watches[i];
    }
    if (poll(files, count, -1) < 0) _exit(1);
    for (nfds_t i = 0; i < count; i++) {
      unsigned flags = (files[i].revents & POLLIN ? DBUS_WATCH_READABLE : 0) |
                       (files[i].revents & POLLOUT ? DBUS_WATCH_WRITABLE : 0) |
                       (files[i].revents & POLLHUP ? DBUS_WATCH_HANGUP : 0) |
                       (files[i].revents & POLLERR ? DBUS_WATCH_ERROR : 0);
      int known = 0;
      /* Another file could have removed this one. */
      for (size_t j = 0; j < sizeof watches / sizeof *watches; j++)
        known |= watches[j] == waiting[i];
      if (flags && known) dbus_watch_handle(waiting[i], flags);
    }
    while (client && dbus_connection_dispatch(client) == DBUS_DISPATCH_DATA_REMAINS) {
    }
  }
}

static void ask(void) {
  DBusError error = DBUS_ERROR_INIT;
  const char *question = QUESTION, *text = "";

  DBusConnection *connection = dbus_bus_get(DBUS_BUS_SESSION, &error);
  check("connect", connection != NULL, &error);
  dbus_connection_set_exit_on_disconnect(connection, FALSE);
  const char *name = dbus_bus_get_unique_name(connection);
  check("name", name && strcmp(name, ":1.1") == 0, NULL);

  DBusMessage *message = dbus_message_new_method_call(SERVICE, PATH_OF_OBJECT, SERVICE, "Ask");
  check("message",
        message && dbus_message_append_args(message, DBUS_TYPE_STRING, &question, DBUS_TYPE_INVALID),
        NULL);
  DBusMessage *reply =
      dbus_connection_send_with_reply_and_block(connection, message, SECONDS * 1000, &error);
  check("call", reply != NULL, &error);
  check("arguments",
        dbus_message_get_args(reply, &error, DBUS_TYPE_STRING, &text, DBUS_TYPE_INVALID), &error);
  if (strcmp(text, ANSWER) != 0) {
    fprintf(stderr, "the bus answered \"%s\"\n", text);
    exit(1);
  }
  dbus_message_unref(message);
  dbus_message_unref(reply);
  dbus_connection_unref(connection);
}

static pid_t bus;
static const char *socket_path;

/* Runs also after a failure. */
static void stop_bus(void) {
  kill(bus, SIGTERM);
  waitpid(bus, NULL, 0);
  unlink(socket_path);
}

int main(int argc, char **argv) {
  char address[200], path[1000], byte;
  int ready[2];

  if (argc != 3 && argc != 4) return 2;
  snprintf(address, sizeof address, "unix:path=%s", argv[1]);
  if (argc == 4) {
    snprintf(path, sizeof path, "%s:%s", argv[3], getenv("PATH"));
    setenv("PATH", path, 1);
  }
  if (*argv[2])
    setenv("DBUS_SESSION_BUS_ADDRESS", argv[2], 1);
  else
    unsetenv("DBUS_SESSION_BUS_ADDRESS");

  /* libdbus must not try every number up to this limit when it closes files. */
  struct rlimit files;
  if (getrlimit(RLIMIT_NOFILE, &files) != 0) return 1;
  files.rlim_cur = files.rlim_max < INT_MAX ? files.rlim_max : INT_MAX;
  if (setrlimit(RLIMIT_NOFILE, &files) != 0) {
    perror("limit of open files");
    return 1;
  }

  /* Both processes end by themselves if something waits forever. */
  alarm(SECONDS);
  if (pipe(ready) != 0) return 1;
  bus = fork();
  if (bus < 0) return 1;
  if (bus == 0) {
    alarm(SECONDS);
    close(ready[0]);
    run_bus(address, ready[1]);
  }
  socket_path = argv[1];
  atexit(stop_bus);
  close(ready[1]);
  if (read(ready[0], &byte, 1) != 1) {
    fprintf(stderr, "the bus did not start\n");
    return 1;
  }
  ask();

  int major, minor, micro;
  dbus_get_version(&major, &minor, &micro);
  printf("libdbus %d.%d.%d: the bus from %s answered\n", major, minor, micro,
         *argv[2] ? argv[2] : "launchd");
  return 0;
}
