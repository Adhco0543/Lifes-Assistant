import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getExpressUser } from "../lib/request-session";
import { parse, zone } from "../lib/stage4/schema";
import { proposePlan } from "../lib/stage4/proposals";
import { researchQuestion } from "../lib/stage4/research";
import { reserveUsage, withUsageContext } from "../lib/usage";
import { stage4PreviewEnabled } from "../lib/stage4/flags";
import { emailDeliveryConfigured } from "../imported/lib/emailDelivery";

const router = Router();
router.post("/life/stage4/propose", async (req, res) => {
  const input = parse(z.object({ kind: z.enum(["situation", "meal_plan"]), description: z.string().trim().min(1).max(4000), timeZone: zone, answers: z.string().max(2000).optional() }).strict(), req.body);
  if (input.kind === "meal_plan" && !stage4PreviewEnabled()) { res.status(404).json({ error: "Meal plans are not available yet." }); return; }
  const user = getExpressUser(req)!, requestId = await reserveUsage(user, "chat", 0, randomUUID());
  res.json(await withUsageContext({ userId: user.uid, requestId, kind: "chat" }, () => proposePlan(user.uid, input)));
});
router.post("/life/research", async (req, res) => {
  const input = parse(z.object({ question: z.string().trim().min(1).max(3000), domain: z.enum(["general", "legal", "medical", "tax", "safety", "product"]),
    jurisdiction: z.string().max(200), previousNoteId: z.string().max(120).optional() }).strict(), req.body);
  const user = getExpressUser(req)!, requestId = await reserveUsage(user, "chat", 0, randomUUID());
  res.json(await withUsageContext({ userId: user.uid, requestId, kind: "chat" }, () => researchQuestion(user.uid, input)));
});
router.get("/life/mail/options", (_req, res) => {
  res.json({ mailApp: true, inAppConfigured: emailDeliveryConfigured(), notice: "Mail-app handoff does not need a connected service. Bella cannot verify whether your mail app sent or delivered the message." });
});
export default router;
