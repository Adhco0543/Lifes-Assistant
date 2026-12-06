import { Router } from "express";
import { getExpressUser } from "../lib/request-session";
import { DocumentStore, validateDocumentId } from "../lib/document-store";
import { usageSnapshot } from "../lib/usage";
import { requestChatCancellation } from "../lib/chat-stream";
import { sweepUser } from "../imported/app/api/cron/life-radar/route";
import { UpdateAssistantSettingsBody, UpdateAssistantAllowanceBody, CancelAssistantReplyBody } from "@workspace/api-zod";

const router = Router();
router.use("/assistant", (_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); });
router.get("/assistant/settings", async (req, res): Promise<void> => {
  const user = getExpressUser(req)!;
  const settings = await new DocumentStore(user.uid).getDocument(`users/${user.uid}/settings/assistant-features`);
  res.json({ webSearchAvailable: true, webSearchEnabled: settings?.data.webSearchEnabled !== false, usage: await usageSnapshot(user) });
});
router.patch("/assistant/settings", async (req, res): Promise<void> => {
  const parsed = UpdateAssistantSettingsBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Choose whether web search is enabled." }); return; }
  const user = getExpressUser(req)!;
  await new DocumentStore(user.uid).patchDocument(`users/${user.uid}/settings/assistant-features`, {
    webSearchEnabled: parsed.data.webSearchEnabled, updatedAt: Date.now(),
  });
  res.json({ ok: true });
});
router.patch("/assistant/allowances", async (req, res): Promise<void> => {
  if (!getExpressUser(req)!.owner) { res.status(403).json({ error: "Only the verified app owner can change allowances." }); return; }
  const parsed = UpdateAssistantAllowanceBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Enter a user ID and whole-number daily limits between 0 and 1000000." }); return; }
  const { userId, dailyMessages, dailyAttachments } = parsed.data;
  validateDocumentId(userId);
  if (!await new DocumentStore(userId).getDocument(`users/${userId}`)) { res.status(404).json({ error: "Workspace user not found." }); return; }
  const { pool } = await import("@workspace/db");
  await pool.query(`INSERT INTO assistant_allowances(user_id,daily_messages,daily_attachments) VALUES($1,$2,$3)
    ON CONFLICT(user_id) DO UPDATE SET daily_messages=$2,daily_attachments=$3,updated_at=now()`, [userId, dailyMessages, dailyAttachments]);
  res.json({ ok: true });
});
router.post("/chat/cancel", async (req, res): Promise<void> => {
  const parsed = CancelAssistantReplyBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "A valid chat request ID is required." }); return; }
  const stopped = await requestChatCancellation(getExpressUser(req)!.uid, parsed.data.requestId);
  res.json({ ok: true, stopped });
});
router.post("/workspace/radar-refresh", async (req, res): Promise<void> => {
  const user = getExpressUser(req)!;
  const changed = await sweepUser(user.uid, true, undefined, true);
  res.json({ ok: true, changes: changed ? 1 : 0 });
});
export default router;
