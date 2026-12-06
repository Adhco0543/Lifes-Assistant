// Request objects are bound to a verified Express session before imported handlers run.
// These compatibility names keep the imported handler contracts stable; no Firebase
// token, identity lookup, request header or request body is trusted here.
export {
  getRequestUser,
  getRequestUser as getFirebaseRequestUser,
  verifyRequest,
  verifyRequest as verifyFirebaseRequest,
  type SessionUser,
  type SessionUser as FirebaseRequestUser,
} from "../../lib/request-session";
