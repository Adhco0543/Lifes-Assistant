import { Router } from "express";
import { Readable } from "node:stream";
import * as chat from "../imported/app/api/chat/route";
import * as radar from "../imported/app/api/life-radar/route";
import * as cron from "../imported/app/api/cron/life-radar/route";
import * as email from "../imported/app/api/email/send/route";
import * as status from "../imported/app/api/system-status/route";
import * as transcribe from "../imported/app/api/transcribe/route";
import * as integrations from "../imported/app/api/integrations/status/route";
import * as googleStart from "../imported/app/api/integrations/google/start/route";
import * as googleCallback from "../imported/app/api/integrations/google/callback/route";
import * as googleFirebase from "../imported/app/api/integrations/google/firebase/route";
import * as googleRevoke from "../imported/app/api/integrations/google/revoke/route";
import * as googleTest from "../imported/app/api/integrations/google/test/route";
import * as githubStart from "../imported/app/api/integrations/github/start/route";
import * as githubCallback from "../imported/app/api/integrations/github/callback/route";
import * as githubRepos from "../imported/app/api/integrations/github/repos/route";
import * as githubRevoke from "../imported/app/api/integrations/github/revoke/route";
import * as githubTest from "../imported/app/api/integrations/github/test/route";

type Handler = (request: Request) => Promise<Response>;
const endpoints: Record<string, Record<string, Handler>> = {
  "/chat": chat,
  "/life-radar": radar,
  "/cron/life-radar": cron,
  "/email/send": email,
  "/system-status": status,
  "/transcribe": transcribe,
  "/integrations/status": integrations,
  "/integrations/google/start": googleStart,
  "/integrations/google/callback": googleCallback,
  "/integrations/google/firebase": googleFirebase,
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
  const handler = endpoint[req.method];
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
  const body = ["GET", "HEAD"].includes(req.method) ? undefined : req.body;
  const request = new Request(`${protocol}://${host}${req.originalUrl}`, {
    method: req.method,
    headers,
    ...(body?.length ? { body } : {}),
  });
  try {
    const response = await handler(request);
    res.status(response.status);
    response.headers.forEach((value, name) => {
      if (name !== "set-cookie") res.setHeader(name, value);
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.setHeader("Set-Cookie", cookies);
    if (response.body) Readable.fromWeb(response.body as any).pipe(res);
    else res.end();
  } catch (error) {
    req.log.error({ err: error }, "Imported API request failed");
    res.status(500).json({ error: "Request could not be completed." });
  }
});
export default router;
