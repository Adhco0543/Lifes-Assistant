import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DocumentStore } from "../../lib/document-store.ts";
import { accountKey, deleteAccountData, deletionState, exportAccountData } from "../../lib/account-lifecycle.ts";
import { removeConversation } from "../../routes/conversations.ts";
import { prepareChatRevision, automaticTitle } from "../../lib/chat-revisions.ts";
import { reserveUsage } from "../../lib/usage.ts";
import { securityHeaders } from "../../../../../config/security-headers.mjs";

const safe = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== "production" && !process.env.REPLIT_DEPLOYMENT;
const run = (name, fn) => test(name, { skip: !safe }, fn);
const owners = [];
let pool, server, base;
const originalFetch = globalThis.fetch;
const originalEnvironment = { NODE_ENV: process.env.NODE_ENV, ENABLE_DEV_TEST_AUTH: process.env.ENABLE_DEV_TEST_AUTH };
function fixture() {
  const uid = "test_db_" + randomUUID().replaceAll("-", "");
  owners.push(uid);
  return new DocumentStore(uid);
}
before(async () => {
  if (!safe) return;
  ({ pool } = await import("@workspace/db"));
  process.env.NODE_ENV = "development"; process.env.ENABLE_DEV_TEST_AUTH = "true";
  globalThis.fetch = (url, options) => {
    assert.equal(new URL(url).hostname, "127.0.0.1", "No remote transports are allowed in isolated contracts.");
    return originalFetch(url, options);
  };
  const { default: app } = await import("../../app.ts");
  server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  globalThis.fetch = originalFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  if (pool) {
    assert.ok(owners.every(uid => /^test_db_[a-f0-9]{32}$/.test(uid)));
    for (const table of ["user_documents", "assistant_usage", "assistant_allowances"]) await pool.query(`DELETE FROM ${table} WHERE user_id=ANY($1::text[])`, [owners]);
    await pool.query("DELETE FROM account_deletion_guards WHERE account_key=ANY($1::text[])", [owners.map(accountKey)]);
    await pool.end();
  }
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
async function request(path, method = "GET", body, cookie) {
  return fetch(base + path, { method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
async function signIn(store) {
  const response = await request("/dev/sign-in", "POST", { userId: store.userId });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}
async function conversation(store, id = "conversation") {
  await store.createDocument(`users/${store.userId}/conversations`, { title: "New Chat", messageCount: 2, createdAt: 1, updatedAt: 2 }, id);
  const collection = `users/${store.userId}/conversations/${id}/messages`;
  await store.createDocument(collection, { role: "user", content: "Plan the fictional orchard", timestamp: 1 }, "question");
  await store.createDocument(collection, { role: "assistant", content: "The original written plan", timestamp: 2 }, "answer");
}
run("privacy and conversation endpoints require a verified session", async () => {
  for (const [path, method] of [["/account/export", "GET"], ["/account", "DELETE"], ["/conversations", "GET"], ["/conversations/one", "PATCH"], ["/conversations/one", "DELETE"]]) {
    assert.equal((await request(path, method, ["PATCH", "DELETE"].includes(method) ? { confirmation: "DELETE MY ACCOUNT" } : undefined)).status, 401);
  }
});
run("account export includes every owned collection and usage row across cursor pages, never another owner", async () => {
  const a = fixture(), b = fixture(); await conversation(a); await conversation(b);
  await a.patchDocument(`users/${a.userId}`, { displayName: "Fictional export owner" });
  await pool.query(`INSERT INTO user_documents(user_id,collection_path,doc_id,data)
    SELECT $1,'records','task-'||i,jsonb_build_object('kind','task','title','Fictional task '||i) FROM generate_series(1,205) i`, [a.userId]);
  await reserveUsage({ uid: a.userId, owner: true }, "chat", 0, "fictional-export");
  await pool.query("INSERT INTO assistant_allowances(user_id,daily_messages,daily_attachments) VALUES($1,10,2)", [a.userId]);
  const response = await request("/account/export", "GET", undefined, await signIn(a));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition"), /attachment/);
  const data = await response.json();
  assert.equal(data.documents.length, 209);
  assert.ok(data.documents.every(row => row.user_id === a.userId));
  assert.equal(data.aiUsage.length, 1); assert.equal(data.aiAllowances.length, 1);
  assert.ok(!JSON.stringify(data).includes(b.userId));
});
run("interrupted export releases its read-only snapshot without changing stored data", async () => {
  const a = fixture(); await conversation(a);
  let writes = 0;
  await assert.rejects(exportAccountData(a.userId, async () => { if (++writes > 3) throw new Error("Synthetic interrupted download"); }));
  assert.ok(await a.getDocument(`users/${a.userId}/conversations/conversation/messages/question`));
  assert.equal((await pool.query("SELECT 1 AS ready")).rows[0].ready, 1);
});
run("search, pin and rename stay inside the session account", async () => {
  const a = fixture(), b = fixture(); await conversation(a); await conversation(b, "private-other");
  const cookie = await signIn(a);
  const search = await (await request("/conversations?search=orchard", "GET", undefined, cookie)).json();
  assert.deepEqual(search.documents.map(doc => doc.id), ["conversation"]);
  assert.equal((await request("/conversations/conversation", "PATCH", { title: "Fictional garden plan", pinned: true, userId: b.userId }, cookie)).status, 200);
  const changed = await a.getDocument(`users/${a.userId}/conversations/conversation`);
  assert.equal(changed.data.pinned, true); assert.equal(changed.data.titleManuallySet, true);
  assert.equal((await request("/conversations/private-other", "PATCH", { title: "Forbidden" }, cookie)).status, 404);
  assert.equal((await b.getDocument(`users/${b.userId}/conversations/private-other`)).data.title, "New Chat");
});
run("conversation cascade is atomic on commit failure, then removes messages and linked retry caches but preserves receipts", async () => {
  const a = fixture(), b = fixture(); await conversation(a); await conversation(b);
  await a.createDocument(`users/${a.userId}/chatRequests`, { conversationId: "conversation", status: "completed" }, "linked");
  await a.createDocument(`users/${a.userId}/events`, { type: "action.receipt" }, "receipt");
  const connect = pool.connect;
  pool.connect = async function () {
    const client = await connect.call(pool);
    return { query: (sql, values) => sql === "COMMIT" ? Promise.reject(new Error("Synthetic commit failure")) : client.query(sql, values), release: () => client.release() };
  };
  try { await assert.rejects(removeConversation(a.userId, "conversation"), /Synthetic commit failure/); }
  finally { pool.connect = connect; }
  assert.ok(await a.getDocument(`users/${a.userId}/conversations/conversation/messages/question`));
  assert.ok(await a.getDocument(`users/${a.userId}/chatRequests/linked`));
  await removeConversation(a.userId, "conversation");
  assert.equal(await a.getDocument(`users/${a.userId}/conversations/conversation`), null);
  assert.equal(await a.getDocument(`users/${a.userId}/conversations/conversation/messages/question`), null);
  assert.equal(await a.getDocument(`users/${a.userId}/chatRequests/linked`), null);
  assert.ok(await a.getDocument(`users/${a.userId}/events/receipt`));
  assert.ok(await b.getDocument(`users/${b.userId}/conversations/conversation`));
});
run("regeneration uses the saved question and cannot repeat tools even with forged browser flags", async () => {
  const a = fixture(), b = fixture(); await conversation(a); await conversation(b, "foreign");
  const body = { conversationId: "conversation", message: "Forged question", enableTools: true, attachments: [{ name: "not-resent" }], revisionOf: { kind: "regenerate", messageId: "answer" } };
  await prepareChatRevision(a, body);
  assert.match(body.message, /Plan the fictional orchard/);
  assert.equal(body.enableTools, false); assert.equal(body.continueResponse, true); assert.deepEqual(body.attachments, []);
  assert.equal((await a.getDocument(`users/${a.userId}/conversations/conversation/messages/answer`)).data.content, "The original written plan");
  await assert.rejects(prepareChatRevision(a, { conversationId: "foreign", message: "x", revisionOf: { kind: "regenerate", messageId: "answer" } }), error => error.status === 404);
});
run("editing is limited to the latest user message and does not execute actions", async () => {
  const a = fixture(); await conversation(a);
  await a.createDocument(`users/${a.userId}/conversations/conversation/messages`, { role: "user", content: "Latest question", timestamp: 3 }, "last");
  await assert.rejects(prepareChatRevision(a, { conversationId: "conversation", message: "Changed older text", revisionOf: { kind: "edit", messageId: "question" } }), error => error.status === 409);
  const body = { conversationId: "conversation", message: "Edited latest question", enableTools: true, revisionOf: { kind: "edit", messageId: "last" } };
  await prepareChatRevision(a, body);
  assert.equal(body.enableTools, false);
  const saved = await a.getDocument(`users/${a.userId}/conversations/conversation/messages/last`);
  assert.equal(saved.data.content, "Edited latest question"); assert.equal(saved.data.edited, true);
});
run("account deletion is isolated, retryable after identity failure, blocks stale writes and retains no raw completed identity", async () => {
  const a = fixture(), b = fixture(); await conversation(a); await conversation(b);
  const cookie = await signIn(a);
  let attempts = 0;
  const user = { uid: a.userId, identitySource: "clerk" };
  await assert.rejects(deleteAccountData(user, async () => { attempts++; throw new Error("Synthetic identity outage"); }), /Retry account removal/);
  assert.equal(await deletionState(a.userId), "pending");
  assert.equal((await pool.query("SELECT count(*)::int n FROM user_documents WHERE user_id=$1", [a.userId])).rows[0].n, 0);
  await assert.rejects(a.patchDocument(`users/${a.userId}/records/stale`, { kind: "task" }), error => error.status === 403);
  await assert.rejects(reserveUsage(user, "chat"), error => error.status === 403);
  assert.equal((await request("/documents?collectionPath=records", "GET", undefined, cookie)).status, 403);
  assert.equal((await (await request("/session", "GET", undefined, cookie)).json()).user.deletionPending, true);
  await deleteAccountData(user, async () => { attempts++; });
  await deleteAccountData(user, async () => { attempts++; });
  assert.equal(attempts, 2);
  const guard = (await pool.query("SELECT * FROM account_deletion_guards WHERE account_key=$1", [accountKey(a.userId)])).rows[0];
  assert.equal(guard.user_id, null); assert.equal(guard.state, "deleted");
  assert.ok(await b.getDocument(`users/${b.userId}/conversations/conversation`));
});
run("typed confirmation is required and request bodies cannot select another account to delete", async () => {
  const a = fixture(), b = fixture(); await conversation(a); await conversation(b);
  const cookie = await signIn(a);
  assert.equal((await request("/account", "DELETE", { confirmation: "delete", userId: b.userId }, cookie)).status, 400);
  assert.ok(await a.getDocument(`users/${a.userId}/conversations/conversation`));
  assert.equal((await request("/account", "DELETE", { confirmation: "DELETE MY ACCOUNT", userId: b.userId }, cookie)).status, 200);
  assert.equal(await a.getDocument(`users/${a.userId}/conversations/conversation`), null);
  assert.ok(await b.getDocument(`users/${b.userId}/conversations/conversation`));
});
test("automatic titles are short and security policy keeps production scripts and framing restricted", () => {
  assert.equal(automaticTitle("Plan the fictional orchard", "Reply"), "Plan the fictional orchard");
  assert.ok(automaticTitle("hello", "Here are several useful next steps for the fictional garden project").length <= 72);
  const policy = securityHeaders(false);
  assert.ok(!/script-src[^;]*unsafe-(inline|eval)/.test(policy["Content-Security-Policy"]));
  assert.match(policy["Content-Security-Policy"], /frame-ancestors 'self';/);
  assert.equal(policy["X-Content-Type-Options"], "nosniff");
  assert.equal(policy["Strict-Transport-Security"], "max-age=31536000");
});
