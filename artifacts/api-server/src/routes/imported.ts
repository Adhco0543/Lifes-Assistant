import { Router } from "express";
import { Readable } from "node:stream";
import { bindRequestSession, getExpressUser } from "../lib/request-session";
import * as chat from "../imported/app/api/chat/route";
import * as radar from "../imported/app/api/life-radar/route";
import * as cron from "../imported/app/api/cron/life-radar/route";
import * as email from "../imported/app/api/email/send/route";
import * as status from "../imported/app/api/system-status/route";
import * as transcribe from "../imported/app/api/transcribe/route";
import * as integrations from "../imported/app/api/integrations/status/route";
import * as googleStart from "../imported/app/api/integrations/google/start/route";
import * as googleCallback from "../imported/app/api/integrations/google/callback/route";
import * as googleRevoke from "../imported/app/api/integrations/google/revoke/route";
import * as googleTest from "../imported/app/api/integrations/google/test/route";
import * as githubStart from "../imported/app/api/integrations/github/start/route";
import * as githubCallback from "../imported/app/api/integrations/github/callback/route";
import * as githubRepos from "../imported/app/api/integrations/github/repos/route";
import * as githubRevoke from "../imported/app/api/integrations/github/revoke/route";
import * as githubTest from "../imported/app/api/integrations/github/test/route";
import { reserveUsage, UsageError, withUsageContext } from "../lib/usage";

type Handler = (request: Request) => Promise<Response>;
type Endpoint = Partial<Record<"GET" | "POST" | "PATCH" | "DELETE" | "PUT", Handler>>;
const endpoints: Record<string, Endpoint> = {
  "/chat": chat,
  "/life-radar": radar,
  "/cron/life-radar": cron,
  "/email/send": email,
  "/system-status": status,
  "/transcribe": transcribe,
  "/integrations/status": integrations,
  "/integrations/google/start": googleStart,
  "/integrations/google/callback": googleCallback,
  "/integrations/google/revoke": googleRevoke,
  "/integrations/google/test": googleTest,
  "/integrations/github/start": githubStart,
  "/integrations/github/callback": githubCallback,
  "/integrations/github/repos": githubRepos,
  "/integrations/github/revoke": githubRevoke,
  "/integrations/github/test": githubTest,
};

const router = Router();
router.use(async (req, res, next): Promise<void> => {
  const endpoint = endpoints[req.path.replace(/\/$/, "")];
  if (!endpoint) { next(); return; }
  const handler = endpoint[req.method as keyof Endpoint];
  if (typeof handler !== "function") {
    res.set("Allow", Object.keys(endpoint).filter(key => /^[A-Z]+$/.test(key)).join(", "));
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach(item => headers.append(name, item));
    else if (value !== undefined) headers.set(name, value);
  }
  const protocol = req.get("x-forwarded-proto")?.split(",")[0] || req.protocol;
  const host = req.get("x-forwarded-host") || req.get("host");
  const body = ["GET", "HEAD"].includes(req.method) ? undefined
    : Buffer.isBuffer(req.body) ? req.body : req.body ? Buffer.from(JSON.stringify(req.body)) : undefined;
  const request = new Request(`${protocol}://${host}${req.originalUrl}`, {
    method: req.method,
    headers,
    ...(body?.length ? { body: new Uint8Array(body) } : {}),
  });
  bindRequestSession(request, getExpressUser(req));
  try {
    const user = getExpressUser(req);
    const kind = req.path === "/transcribe" ? "transcription" : req.path === "/life-radar" ? "radar" : null;
    const usageId = kind && user ? await reserveUsage(user, kind, kind === "transcription" ? 1 : 0) : null;
    const response = usageId && kind && user
      ? await withUsageContext({ userId: user.uid, requestId: usageId, kind }, () => handler(request))
      : await handler(request);
    res.status(response.status);
    response.headers.forEach((value, name) => {
      if (name !== "set-cookie") res.setHeader(name, value);
    });
    // Only OAuth browser-nonce cookies are supported by these handlers.
    // Never forward arbitrary cookie names from a future handler/provider.
    const cookies = response.headers.getSetCookie().filter(cookie =>
      /^life_(?:google|github)_oauth_nonce=/.test(cookie)
    );
    if (cookies.length) res.setHeader("Set-Cookie", cookies);
    if (response.body) {
      if (response.headers.get("content-type")?.includes("text/event-stream")) res.flushHeaders();
      const readable = Readable.fromWeb(response.body as any);
      res.on("close", () => readable.destroy());
      readable.on("error", () => { if (!res.writableEnded) res.end(); });
      readable.pipe(res);
    }
    else res.end();
  } catch (error) {
    if (error instanceof UsageError) {
      res.set("Retry-After", String(error.retryAfter)).status(429).json({ error: error.message }); return;
    }
    req.log.error("Imported API request temporarily unavailable");
    res.status(503).json({ error: "The assistant is temporarily unavailable. Your message was kept for retry." });
  }
});
export default router;
