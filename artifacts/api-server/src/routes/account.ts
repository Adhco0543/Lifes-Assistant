import { Router } from "express";
import { once } from "node:events";
import { RemoveOwnAccountBody } from "@workspace/api-zod";
import { deleteAccountData, exportAccountData } from "../lib/account-lifecycle";
import { getExpressUser, DEV_COOKIE } from "../lib/request-session";

const router = Router();
router.get("/account/export", async (req, res, next): Promise<void> => {
  const download = new AbortController();
  res.once("close", () => download.abort());
  res.set({ "Cache-Control": "private, no-store", "Content-Type": "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="lifes-assistant-data-${new Date().toISOString().slice(0, 10)}.json"` });
  try {
    await exportAccountData(getExpressUser(req)!.uid, async part => {
      if (res.destroyed) throw new Error("Download interrupted.");
      if (!res.write(part)) await once(res, "drain", { signal: download.signal });
    });
    res.end();
  } catch (error) { if (res.headersSent) res.destroy(); else next(error); }
});
router.delete("/account", async (req, res): Promise<void> => {
  const parsed = RemoveOwnAccountBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Type DELETE MY ACCOUNT to confirm permanent removal.' }); return; }
  try {
    await deleteAccountData(getExpressUser(req)!);
    res.clearCookie(DEV_COOKIE, { path: "/" });
    res.json({ ok: true });
  } catch {
    req.log.warn({ kind: "account-removal-pending" }, "Account removal needs retry");
    res.status(503).json({ error: "Account removal is not complete. Access is blocked while removal is pending. Retry to finish; do not create a replacement account yet." });
  }
});
export default router;
