import type { RequestHandler, Request as ExpressRequest } from "express";
import { getAuth } from "@clerk/express";
import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { verifiedProfile } from "./verified-profile";
import { deletionState } from "./account-lifecycle";

export type SessionUser = {
  uid: string; email?: string; displayName?: string; emailVerified?: boolean;
  registeredAt?: number; identitySource?: "clerk" | "development"; owner?: boolean;
  deletionPending?: boolean;
};
const sessions = new WeakMap<Request, SessionUser>();
const expressSessions = new WeakMap<ExpressRequest, SessionUser>();
const devSigningKey = randomBytes(32);
export const DEV_COOKIE = "life_dev_session";

export function devTestAuthEnabled(): boolean {
  return process.env.ENABLE_DEV_TEST_AUTH === "true"
    && process.env.NODE_ENV === "development"
    && !process.env.REPLIT_DEPLOYMENT;
}
function signature(payload: string): string {
  return createHmac("sha256", devSigningKey).update(payload).digest("base64url");
}
export function createDevSession(userId: string): string {
  if (!devTestAuthEnabled() || !/^test_[a-zA-Z0-9_-]{1,80}$/.test(userId)) throw new Error("Test authentication is disabled.");
  const payload = Buffer.from(JSON.stringify({ uid: userId, expires: Date.now() + 60 * 60_000 })).toString("base64url");
  return `${payload}.${signature(payload)}`;
}
function readDevSession(request: ExpressRequest): SessionUser | null {
  if (!devTestAuthEnabled()) return null;
  const cookie = request.headers.cookie?.split(";").map(value => value.trim()).find(value => value.startsWith(DEV_COOKIE + "="));
  const [payload, mac] = (cookie?.slice(DEV_COOKIE.length + 1) || "").split(".");
  if (!payload || !mac || mac.length > 100) return null;
  const expected = Buffer.from(signature(payload));
  const supplied = Buffer.from(mac);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
  try {
    const user = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!/^test_[a-zA-Z0-9_-]{1,80}$/.test(user.uid) || user.expires < Date.now()) return null;
    return { uid: user.uid, email: `${user.uid}@example.invalid`, displayName: "Test User", identitySource: "development", emailVerified: false, owner: false };
  } catch { return null; }
}
export function getExpressUser(request: ExpressRequest): SessionUser | null {
  return expressSessions.get(request) ?? null;
}
export function bindRequestSession(request: Request, user: SessionUser | null): void {
  if (user) sessions.set(request, user);
}
export async function getRequestUser(request: Request): Promise<SessionUser | null> {
  return sessions.get(request) ?? null;
}
export async function verifyRequest(request: Request): Promise<boolean> {
  return sessions.has(request);
}

/** Browser identity comes exclusively from Clerk verification or a guarded test cookie. */
export const requireSession: RequestHandler = async (req, res, next) => {
  const path = req.path.replace(/\/$/, "");
  // Scheduled Radar is a service operation, never a client-supplied user identity.
  if (path === "/cron/life-radar") {
    const configured = process.env.CRON_SECRET;
    const received = req.get("authorization");
    const expected = configured ? `Bearer ${configured}` : "";
    if (!expected || !received || Buffer.byteLength(received) !== Buffer.byteLength(expected)
        || !timingSafeEqual(Buffer.from(received), Buffer.from(expected))) {
      res.status(401).json({ error: "Authentication required." }); return;
    }
    next(); return;
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    const host = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
    if (origin) {
      try {
        if (new URL(origin).host !== host) {
          res.status(403).json({ error: "Cross-origin action rejected." }); return;
        }
      } catch { res.status(403).json({ error: "Invalid request origin." }); return; }
    }
  }
  if (["/healthz", "/health", "/integrations/google/callback", "/integrations/github/callback"].includes(path)
      || path.startsWith("/__clerk/")
      || (devTestAuthEnabled() && path === "/dev/sign-in")) {
    next(); return;
  }
  let user = readDevSession(req);
  let checkedDeletion = false;
  if (!user) {
    try {
      const auth = getAuth(req);
      if (auth.userId && auth.sessionId) {
        const state = await deletionState(auth.userId);
        checkedDeletion = true;
        user = state ? { uid: auth.userId, identitySource: "clerk", deletionPending: true } : await verifiedProfile(auth.userId);
      }
    } catch {
      res.status(503).json({ error: "Your sign-in service is temporarily unavailable. Please retry." }); return;
    }
  }
  if (!user) { res.status(401).json({ error: "Authentication required." }); return; }
  try {
    if (user.deletionPending || (!checkedDeletion && await deletionState(user.uid))) {
      user.deletionPending = true;
      if (!(path === "/session" || (path === "/account" && req.method === "DELETE") || path === "/dev/sign-out")) {
        res.status(403).json({ error: "Account removal is pending. Finish removing your account or sign out." }); return;
      }
    }
  } catch { res.status(503).json({ error: "Your workspace is temporarily unavailable. Please retry." }); return; }
  expressSessions.set(req, user);
  next();
};
