/* A module for PKCS #11 that can only open a session. */

#include <stddef.h>

#include "pkcs11.h"

static CK_RV initialize(void *arguments) {
  (void)arguments;
  return CKR_OK;
}

static CK_RV finalize(void *reserved) {
  (void)reserved;
  return CKR_OK;
}

static CK_RV open_session(CK_SLOT_ID slot, CK_FLAGS flags, void *application, CK_NOTIFY notify,
                          CK_SESSION_HANDLE *session) {
  (void)application;
  (void)notify;
  if (slot != SLOT || flags != CKF_SERIAL_SESSION) return CKR_ARGUMENTS_BAD;
  *session = SESSION;
  return CKR_OK;
}

static CK_RV close_session(CK_SESSION_HANDLE session) {
  return session == SESSION ? CKR_OK : CKR_SESSION_HANDLE_INVALID;
}

CK_RV C_GetFunctionList(CK_FUNCTION_LIST **list) {
  static CK_FUNCTION_LIST functions = {
      .version = {2, 40},
      .C_Initialize = initialize,
      .C_Finalize = finalize,
      .C_GetFunctionList = C_GetFunctionList,
      .C_OpenSession = open_session,
      .C_CloseSession = close_session,
  };
  *list = &functions;
  return CKR_OK;
}
