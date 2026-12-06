import * as webPush from "web-push";
import { z } from "zod";
import { DocumentStore, DocumentStoreError } from "./document-store";
import { emailDeliveryConfigured, deliverEmail } from "../imported/lib/emailDelivery";
import { deletionState } from "./account-lifecycle";
import { lifeLoop, unpackLife } from "./life-service";
import { nextOccurrence, parse, stableId } from "./life-validation";
import { logger } from "./logger";
import { decodeSubscription } from "./push-subscription";
import { createHash } from "node:crypto";

export function notificationChannels() {
  const pushConfigured = Boolean(process.env.WEB_PUSH_PUBLIC_KEY && process.env.WEB_PUSH_PRIVATE_KEY && process.env.WEB_PUSH_CONTACT);
  return { pushConfigured, emailConfigured: emailDeliveryConfigured(), publicKey: pushConfigured ? process.env.WEB_PUSH_PUBLIC_KEY! : null,
    inAppActive: true, backgroundActive: false, pushDeliveryVerified: false,
    backgroundNotice: "No independent background job is enabled. In-app and running-server checks work; sleeping hosting can delay reminders." };
}
const subscriptionSchema = z.object({
  endpoint: z.string().url().max(4096),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ auth: z.string().regex(/^[A-Za-z0-9_-]{10,128}$/), p256dh: z.string().regex(/^[A-Za-z0-9_-]{40,256}$/) }).strict(),
}).strict();
export function validateSubscription(value: unknown) {
  const sub = parse(subscriptionSchema, value), url = new URL(sub.endpoint);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
    !["fcm.googleapis.com", "push.services.mozilla.com", "web.push.apple.com", "notify.windows.com"].some(host => url.hostname === host || url.hostname.endsWith("." + host))) {
    throw new DocumentStoreError("This browser's push service is not supported. In-app reminders remain available.", 400);
  }
  return sub;
}
export async function sweepRemindersForUser(uid: string, now = Date.now()) {
  return new DocumentStore(uid).transaction(async store => {
    let delivered = 0;
    for await (const document of store.matchingLifeDocuments({ kind: "reminder", status: "active", dueBefore: now })) {
      const reminder = unpackLife(document).data;
      if (reminder.status !== "active" || typeof reminder.nextAt !== "number" || reminder.nextAt > now) continue;
      const dueAt = reminder.nextAt, id = stableId(uid, document.id, String(dueAt)), path = `users/${uid}/records/${id}`;
      if (!await store.getDocument(path)) {
        await store.createDocument(`users/${uid}/records`, {
          kind: "reminder_occurrence", data: { reminderId: document.id, generation: reminder.generation || "", title: reminder.title,
            dueAt, status: "due", timeZone: reminder.timeZone, channels: reminder.channels, inAppDeliveredAt: now },
          createdAt: now, updatedAt: now,
        }, id);
        await store.createDocument(`users/${uid}/events`, {
          eventName: "reminder.due", data: { actor: "system", status: "done", summary: reminder.title, tool: "reminder.in_app", recordId: id, linkedView: "reminders" }, createdAt: now,
        }, stableId(id, "receipt"));
        await lifeLoop(store, id, reminder.title, `Reminder due at ${new Date(dueAt).toISOString()} (${reminder.timeZone}). Open Reminders to snooze or mark done.`, dueAt, false, "reminders");
        delivered++;
      }
      // Coalesce missed repeats to one due notice, rather than flooding a returning user.
      const nextAt = nextOccurrence(reminder as any, Math.max(now, dueAt));
      await store.patchDocument(document.path, { data: { ...reminder, nextAt }, updatedAt: now }, document.updateTime);
    }
    return { inAppDelivered: delivered };
  });
}
export type ReminderTransport = {
  push: (subscription: any, payload: string) => Promise<unknown>;
  email: (input: { to: string; subject: string; text: string; idempotencyKey: string }) => Promise<unknown>;
};
const realTransport: ReminderTransport = {
  push: (subscription, payload) => {
    const config = notificationChannels();
    if (!config.pushConfigured) throw new Error("Push not configured");
    return webPush.sendNotification(subscription, payload, { TTL: 3600, vapidDetails: {
      subject: process.env.WEB_PUSH_CONTACT!, publicKey: process.env.WEB_PUSH_PUBLIC_KEY!, privateKey: process.env.WEB_PUSH_PRIVATE_KEY!,
    } });
  },
  email: async input => {
    const result = await deliverEmail(input);
    if (!result.ok) throw new Error("Email was not accepted");
    return result;
  },
};
/** Durable, at-most-once channel attempts. Never retry an ambiguous provider result.
 * A crash after claiming may miss push/email; the committed in-app occurrence remains.
 */
export async function deliverReminderChannels(uid: string, transport = realTransport, configured = notificationChannels(), decode = decodeSubscription) {
  if (!configured.pushConfigured && !configured.emailConfigured) return;
  const store = new DocumentStore(uid), root = `users/${uid}`;
  const subscription = await store.getDocument(`${root}/settings/web-push`);
  const owner = await store.getDocument(root);
  for await (const doc of store.matchingLifeDocuments({ kind: "reminder_occurrence", status: "due", externalPending: true })) {
    const occurrence = unpackLife(doc).data;
    const subscriptions = Array.isArray(subscription?.data.subscriptions) ? subscription!.data.subscriptions as any[]
      : subscription?.data.sealedSubscription ? [{ id: "legacy", sealedSubscription: subscription.data.sealedSubscription }] : [];
    const targets: Array<{ channel: "push" | "email"; id: string; sealedSubscription?: string }> = [
      { channel: "email", id: "email" }, ...subscriptions.map(sub => ({ ...sub, channel: "push" as const })),
    ];
    for (const target of targets) {
      const { channel } = target;
      if (!occurrence.channels?.[channel] || (channel === "push" ? !configured.pushConfigured || !subscription?.data.enabled : !configured.emailConfigured || owner?.data.emailVerified !== true || !owner?.data.email)) continue;
      const deliveryId = stableId(uid, doc.id, channel, target.id), deliveryPath = `${root}/settings/${deliveryId}`;
      const claimed = await store.transaction(async tx => {
        if (await tx.getDocument(deliveryPath)) return false;
        const current = await tx.getDocument(doc.path), reminder = await tx.getDocument(`${root}/records/${occurrence.reminderId}`);
        if (channel === "push" && !(await tx.getDocument(`${root}/settings/web-push`))?.data.enabled) return false;
        if ((current?.data.data as any)?.status !== "due" || (reminder?.data.data as any)?.status !== "active" ||
          (reminder?.data.data as any)?.generation !== occurrence.generation) return false;
        await tx.createDocument(`${root}/settings`, { kind: "reminder_delivery", occurrenceId: doc.id, channel, status: "claimed", claimedAt: Date.now() }, deliveryId);
        return true;
      });
      if (!claimed || await deletionState(uid)) continue;
      let status = "unknown";
      try {
        if (channel === "push") {
          await transport.push(validateSubscription(decode(String(target.sealedSubscription))), JSON.stringify({ title: "Bella reminder", body: String(occurrence.title).slice(0, 240), tag: doc.id, ownerTag: createHash("sha256").update(uid).digest("hex"), url: "/" }));
        } else await transport.email({ to: String(owner!.data.email), subject: "Bella reminder", text: String(occurrence.title), idempotencyKey: deliveryId });
        status = "accepted";
      } catch { status = "failed_or_unknown"; }
      await store.patchDocument(deliveryPath, { status, finishedAt: Date.now() });
    }
    const relevant = targets.filter(target => occurrence.channels?.[target.channel]);
    if (relevant.length && (await Promise.all(relevant.map(target => store.getDocument(`${root}/settings/${stableId(uid, doc.id, target.channel, target.id)}`)))).every(Boolean)) {
      await store.transaction(async tx => {
        const latest = await tx.getDocument(doc.path), data = latest?.data.data as any;
        if (latest && data?.status === "due" && !data.externalComplete) await tx.patchDocument(doc.path, { data: { ...data, externalComplete: true } }, latest.updateTime);
      });
    }
  }
}
let sweeping = false;
export async function sweepAllReminders(now = Date.now()) {
  if (sweeping) return { skipped: true };
  sweeping = true;
  try {
    const { pool } = await import("@workspace/db");
    const users = await pool.query(`SELECT DISTINCT user_id FROM user_documents WHERE collection_path='records' AND (
      (data->>'kind' IN ('reminder','routine') AND data->'data'->>'status'='active'
        AND jsonb_typeof(data->'data'->'nextAt')='number' AND data->'data'->'nextAt' <= to_jsonb($1::bigint))
      OR (data->>'kind'='reminder_occurrence' AND data->'data'->>'status'='due'
        AND coalesce(data->'data'->>'externalComplete','false')<>'true'
        AND (data->'data'->'channels'->>'push'='true' OR data->'data'->'channels'->>'email'='true')))`, [Math.floor(now)]);
    let count = 0;
    for (const row of users.rows) {
      if (await deletionState(row.user_id)) continue;
      try { count += (await sweepRemindersForUser(row.user_id, now)).inAppDelivered; await deliverReminderChannels(row.user_id);
        const { sweepRoutines } = await import("./stage4/household"); await sweepRoutines(row.user_id, now);
      }
      catch { logger.warn({ kind: "reminder_sweep" }, "A reminder sweep could not finish; in-app delivery will retry safely."); }
    }
    return { inAppDelivered: count };
  } finally { sweeping = false; }
}
export function startReminderSchedule() {
  const timer = setInterval(() => { void sweepAllReminders(); }, 30_000);
  timer.unref();
}
