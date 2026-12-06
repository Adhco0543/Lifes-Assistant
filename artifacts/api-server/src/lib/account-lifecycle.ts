import { createHash } from "node:crypto";
import { clerkClient } from "@clerk/express";
import { pool } from "@workspace/db";
import type { SessionUser } from "./request-session";
import { cancelUserChats } from "./chat-stream";

type Queryable = { query: (text: string, values?: unknown[]) => Promise<any> };
export const accountKey = (uid: string) => createHash("sha256").update("life-deletion:" + uid).digest("hex");
export class AccountDeletionError extends Error {
  readonly status = 403;
  constructor() { super("Account removal is pending. Finish removing your account or sign out."); }
}
export async function deletionState(uid: string): Promise<string | null> {
  const result = await pool.query("SELECT state FROM account_deletion_guards WHERE account_key=$1", [accountKey(uid)]);
  return result.rows[0]?.state ?? null;
}
export async function assertAccountWritable(client: Queryable, uid: string): Promise<void> {
  if ((await client.query("SELECT state FROM account_deletion_guards WHERE account_key=$1", [accountKey(uid)])).rows.length) throw new AccountDeletionError();
}

/** Snapshot cursors avoid a hidden document limit and large server-side buffers. */
export async function exportAccountData(uid: string, write: (part: string) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await write(JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), accountId: uid }).slice(0, -1));
    const collections = [
      ["documents", "user_documents"], ["aiUsage", "assistant_usage"], ["aiAllowances", "assistant_allowances"],
    ] as const;
    for (const [name, table] of collections) {
      await write(`,${JSON.stringify(name)}:[`);
      await client.query(`DECLARE account_export NO SCROLL CURSOR FOR SELECT * FROM ${table} WHERE user_id=$1`, [uid]);
      let first = true;
      for (;;) {
        const page = await client.query("FETCH FORWARD 200 FROM account_export");
        for (const row of page.rows) { await write((first ? "" : ",") + JSON.stringify(row)); first = false; }
        if (page.rows.length < 200) break;
      }
      await client.query("CLOSE account_export");
      await write("]");
    }
    await write("}");
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

/**
 * Provider and database cannot share a transaction. Remove app rows first,
 * block stale/in-flight writes, then remove identity. A failed provider removal
 * remains retryable; completed guards retain only an irreversible account hash.
 */
export async function deleteAccountData(
  user: SessionUser,
  removeIdentity: (uid: string) => Promise<unknown> = uid => clerkClient.users.deleteUser(uid),
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [user.uid]);
    await client.query(`INSERT INTO account_deletion_guards(account_key,user_id,state) VALUES($1,$2,'pending')
      ON CONFLICT DO NOTHING`, [accountKey(user.uid), user.uid]);
    await client.query("DELETE FROM user_documents WHERE user_id=$1", [user.uid]);
    await client.query("DELETE FROM assistant_usage WHERE user_id=$1", [user.uid]);
    await client.query("DELETE FROM assistant_allowances WHERE user_id=$1", [user.uid]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  cancelUserChats(user.uid);
  if (await deletionState(user.uid) === "deleted") return;
  if (user.identitySource !== "development") {
    try { await removeIdentity(user.uid); }
    catch (error) {
      // An already-removed sign-in identity makes retries safe.
      if ((error as { status?: number }).status !== 404) throw new Error("Account removal could not be finished. Your app data is removed and access is blocked. Retry account removal.");
    }
  }
  await pool.query("UPDATE account_deletion_guards SET user_id=NULL,state='deleted' WHERE account_key=$1", [accountKey(user.uid)]);
}
