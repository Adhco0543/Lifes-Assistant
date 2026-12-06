import { randomUUID } from "node:crypto";
import type { SessionUser } from "./request-session";
import { logger } from "./logger";
import { AsyncLocalStorage } from "node:async_hooks";

export type UsageKind = "chat" | "transcription" | "radar";
type UsageContext = { userId: string; requestId: string; kind: UsageKind; reported?: boolean };
const usageContext = new AsyncLocalStorage<UsageContext>();
export async function withUsageContext<T>(context: UsageContext, operation: () => Promise<T>): Promise<T> {
  return usageContext.run(context, async () => {
    try { return await operation(); }
    finally { if (!context.reported) await recordAiUsage(undefined); }
  });
}
export async function recordAiUsage(usage: { input_tokens?: number; output_tokens?: number } | undefined, model?: string) {
  const context = usageContext.getStore();
  if (!context) return;
  context.reported = true;
  try { await logUsage(context.userId, context.requestId, context.kind, usage, model); }
  catch { logger.warn({ requestId: context.requestId }, "Token accounting write temporarily unavailable"); }
}
export class UsageError extends Error {
  readonly status = 429;
  readonly retryAfter: number;
  constructor(message: string, retryAfter = 60) { super(message); this.retryAfter = retryAfter; }
}
export function configuredAllowance(name: string, fallback: number): number {
  const value = process.env[name];
  return value !== undefined && /^\d+$/.test(value) ? Math.min(1_000_000, Number(value)) : fallback;
}
export const defaultAllowances = () => ({
  dailyMessages: configuredAllowance("AI_DAILY_MESSAGES", 200),
  dailyAttachments: configuredAllowance("AI_DAILY_ATTACHMENTS", 20),
});
export function isOwnerEmail(email: string | undefined, verified: boolean, ownerEmail = process.env.OWNER_EMAIL): boolean {
  return Boolean(verified && email && ownerEmail && email.trim().toLowerCase() === ownerEmail.trim().toLowerCase());
}
export async function usageSnapshot(user: SessionUser) {
  const { pool } = await import("@workspace/db");
  const day = new Date().toISOString().slice(0, 10);
  const [allowance, totals] = await Promise.all([
    pool.query("SELECT daily_messages,daily_attachments FROM assistant_allowances WHERE user_id=$1", [user.uid]),
    pool.query("SELECT count(*)::int AS messages,coalesce(sum(attachments),0)::int AS attachments, sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens FROM assistant_usage WHERE user_id=$1 AND day=$2", [user.uid, day]),
  ]);
  const defaults = defaultAllowances();
  return {
    day, resetTime: "00:00 UTC", ownerExempt: user.owner === true,
    limits: allowance.rows[0] ? { dailyMessages: allowance.rows[0].daily_messages, dailyAttachments: allowance.rows[0].daily_attachments } : defaults,
    used: totals.rows[0],
  };
}

/** One serialized reservation per actual AI operation; cached chat replies skip this. */
export async function reserveUsage(user: SessionUser, kind: UsageKind, attachments = 0, requestId = randomUUID()): Promise<string> {
  const { pool } = await import("@workspace/db");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [user.uid]);
    const { assertAccountWritable } = await import("./account-lifecycle");
    await assertAccountWritable(client, user.uid);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-usage:${user.uid}`]);
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const rates = {
      chat: [configuredAllowance("AI_CHAT_BURST", 8), configuredAllowance("AI_CHAT_PER_MINUTE", 40)],
      transcription: [configuredAllowance("AI_TRANSCRIPTION_BURST", 3), configuredAllowance("AI_TRANSCRIPTION_PER_MINUTE", 10)],
      radar: [configuredAllowance("AI_RADAR_BURST", 5), configuredAllowance("AI_RADAR_PER_MINUTE", 20)],
    }[kind];
    const counts = await client.query(
      `SELECT count(*)::int AS minute,count(*) FILTER(WHERE created_at>now()-interval '10 seconds')::int AS burst
       FROM assistant_usage WHERE user_id=$1 AND kind=$2 AND created_at>now()-interval '1 minute'`, [user.uid, kind]);
    if (!user.owner && (counts.rows[0].burst >= rates[0] || counts.rows[0].minute >= rates[1])) {
      throw new UsageError("You're sending requests a little quickly. Please wait a minute and retry.", 60);
    }
    const allowance = await client.query("SELECT * FROM assistant_allowances WHERE user_id=$1", [user.uid]);
    const totals = await client.query("SELECT count(*)::int AS messages,coalesce(sum(attachments),0)::int AS attachments FROM assistant_usage WHERE user_id=$1 AND day=$2", [user.uid, day]);
    const limits = allowance.rows[0];
    const defaults = defaultAllowances();
    if (!user.owner && (totals.rows[0].messages >= (limits?.daily_messages ?? defaults.dailyMessages)
        || totals.rows[0].attachments + attachments > (limits?.daily_attachments ?? defaults.dailyAttachments))) {
      const untilReset = Math.max(1, Math.ceil((Date.parse(day + "T00:00:00Z") + 86_400_000 - now.getTime()) / 1000));
      throw new UsageError("You've reached your daily assistant allowance. It resets at 00:00 UTC. Your message is kept for retry.", untilReset);
    }
    await client.query("INSERT INTO assistant_usage(user_id,request_id,kind,day,attachments) VALUES($1,$2,$3,$4,$5)",
      [user.uid, requestId, kind, day, attachments]);
    await client.query("COMMIT");
    return requestId;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

export async function logUsage(userId: string, requestId: string, kind: UsageKind, usage: { input_tokens?: number; output_tokens?: number } | undefined, model?: string) {
  const input = Number.isSafeInteger(usage?.input_tokens) ? usage!.input_tokens! : null;
  const output = Number.isSafeInteger(usage?.output_tokens) ? usage!.output_tokens! : null;
  logger.info({ userId, requestId, kind, model, inputTokens: input, outputTokens: output }, "AI token usage");
  const { pool } = await import("@workspace/db");
  await pool.query(`UPDATE assistant_usage SET
    input_tokens=CASE WHEN $4::integer IS NULL THEN input_tokens ELSE coalesce(input_tokens,0)+$4 END,
    output_tokens=CASE WHEN $5::integer IS NULL THEN output_tokens ELSE coalesce(output_tokens,0)+$5 END
    WHERE user_id=$1 AND request_id=$2 AND kind=$3`, [userId, requestId, kind, input, output]);
}
