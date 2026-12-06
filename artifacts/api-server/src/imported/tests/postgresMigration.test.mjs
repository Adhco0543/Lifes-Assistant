import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DocumentStore, normalizeDocument, DocumentStoreError } from "../../lib/document-store.ts";
import { devTestAuthEnabled, createDevSession } from "../../lib/request-session.ts";
import { saveMessageAtomically, makeTaskAtomically } from "../../routes/documents.ts";
import { ToolExecutor } from "../lib/tools/executor.ts";

const safeDatabase = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== "production"
  && !process.env.REPLIT_DEPLOYMENT;
const run = (name, fn) => test(name, { skip: !safeDatabase }, fn);
const owners = [];
let pool;
let server;
let base;
const originalFetch = globalThis.fetch;
const originalEnv = {
  NODE_ENV: process.env.NODE_ENV, ENABLE_DEV_TEST_AUTH: process.env.ENABLE_DEV_TEST_AUTH,
  REPLIT_DEPLOYMENT: process.env.REPLIT_DEPLOYMENT,
};
function fixture() {
  const uid = `test_db_${randomUUID().replaceAll("-", "")}`;
  owners.push(uid);
  return new DocumentStore(uid);
}
before(async () => {
  if (!safeDatabase) return;
  ({ pool } = await import("@workspace/db"));
  process.env.NODE_ENV = "development";
  process.env.ENABLE_DEV_TEST_AUTH = "true";
  globalThis.fetch = (url, options) => {
    assert.equal(new URL(url).hostname, "127.0.0.1", "Unit/contract tests must not call an external HTTP service.");
    return originalFetch(url, options);
  };
  const { default: app } = await import("../../app.ts");
  server = await new Promise(resolve => {
    const running = app.listen(0, "127.0.0.1", () => resolve(running));
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  globalThis.fetch = originalFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  if (pool) {
    assert.ok(owners.every(uid => /^test_db_[a-f0-9]+$/.test(uid)));
    if (owners.length) {
      await pool.query("DELETE FROM user_documents WHERE user_id = ANY($1::text[])", [owners]);
      await pool.query("DELETE FROM assistant_usage WHERE user_id = ANY($1::text[])", [owners]);
      await pool.query("DELETE FROM assistant_allowances WHERE user_id = ANY($1::text[])", [owners]);
    }
    await pool.end();
  }
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
async function request(path, method = "GET", body, cookie, headers = {}) {
  return fetch(base + path, {
    method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function signIn(store) {
  const response = await request("/dev/sign-in", "POST", { userId: store.userId });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

run("every browser data and AI route rejects unsigned requests before touching providers", async () => {
  const endpoints = [
    ["/documents", "GET"], ["/documents", "POST"], ["/documents", "PATCH"], ["/documents", "DELETE"],
    ["/documents/query", "POST"], ["/workspace/save-message", "POST"], ["/workspace/task-from-loop", "POST"],
    ["/workspace/open", "POST"], ["/session", "GET"], ["/chat", "POST"], ["/life-radar", "POST"],
    ["/transcribe", "POST"], ["/email/send", "POST"], ["/system-status", "GET"],
    ["/integrations/status", "GET"], ["/integrations/google/start", "POST"],
    ["/integrations/google/test", "POST"], ["/integrations/google/revoke", "POST"],
    ["/integrations/github/start", "POST"], ["/integrations/github/test", "POST"],
    ["/integrations/github/repos", "POST"], ["/integrations/github/revoke", "POST"],
  ];
  for (const [path, method] of endpoints) {
    const response = await request(path, method, ["GET", "DELETE"].includes(method) ? undefined : {}, undefined, { "x-user-id": "forged" });
    assert.equal(response.status, 401, `${method} ${path}`);
  }
});
run("document store rejects foreign paths for reads, writes, deletes and queries", async () => {
  const a = fixture(), b = fixture();
  await b.createDocument(`users/${b.userId}/records`, { kind: "task", title: "B only" }, "private");
  await assert.rejects(a.getDocument(`users/${b.userId}/records/private`), error => error.status === 403);
  await assert.rejects(a.patchDocument(`users/${b.userId}/records/private`, { title: "Stolen" }), error => error.status === 403);
  await assert.rejects(a.deleteDocument(`users/${b.userId}/records/private`), error => error.status === 403);
  await assert.rejects(a.createDocument(`users/${b.userId}/records`, { title: "Stolen" }), error => error.status === 403);
  await assert.rejects(a.query({ parentPath: `users/${b.userId}`, collectionId: "records" }), error => error.status === 403);
  assert.equal((await b.getDocument(`users/${b.userId}/records/private`)).data.title, "B only");
});
run("REST ownership comes only from session even when body and headers name another user", async () => {
  const a = fixture(), b = fixture();
  await b.createDocument(`users/${b.userId}/records`, { kind: "task", title: "B only" }, "same-id");
  const cookie = await signIn(a);
  const write = await request("/documents", "POST", {
    userId: b.userId, collectionPath: "records", docId: "same-id", data: { kind: "task", title: "A only", userId: b.userId },
  }, cookie, { "x-user-id": b.userId });
  assert.equal(write.status, 201);
  const result = await (await request("/documents?collectionPath=records&docId=same-id", "GET", undefined, cookie)).json();
  assert.equal(result.document.data.title, "A only");
  assert.equal(result.document.data.userId, a.userId);
  assert.equal((await b.getDocument(`users/${b.userId}/records/same-id`)).data.title, "B only");
  assert.equal((await request(`/documents?collectionPath=users/${b.userId}/records`, "GET", undefined, cookie)).status, 400);
});
run("cross-origin test login and writes are rejected and chat claims stay server-owned", async () => {
  const store = fixture();
  const crossOrigin = { Origin: "https://example.invalid" };
  assert.equal((await request("/dev/sign-in", "POST", { userId: store.userId }, undefined, crossOrigin)).status, 403);
  const cookie = await signIn(store);
  assert.equal((await request("/documents", "POST", { collectionPath: "records", docId: "forbidden", data: {} }, cookie, crossOrigin)).status, 403);
  assert.equal((await request("/documents", "POST", { collectionPath: "chatRequests", docId: "forbidden", data: { status: "completed" } }, cookie)).status, 403);
  assert.equal(await store.getDocument(`users/${store.userId}/chatRequests/forbidden`), null);
});
run("optimistic concurrency permits exactly one writer for a shared version", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  await store.createDocument(`${root}/records`, { kind: "task", value: "initial" }, "versioned");
  const before = await store.getDocument(`${root}/records/versioned`);
  const results = await Promise.allSettled([
    store.patchDocument(before.path, { value: "one" }, before.updateTime),
    store.patchDocument(before.path, { value: "two" }, before.updateTime),
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.status, 409);
  assert.equal((await store.getDocument(before.path)).updateTime, "2");
});
run("an oversized merge is rejected without leaking row details or modifying the document", async () => {
  const store = fixture(), path = `users/${store.userId}/records/large`;
  const fields = prefix => Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`${prefix}${i}`, "x".repeat(20_000)]));
  await store.createDocument(`users/${store.userId}/records`, fields("a"), "large");
  await assert.rejects(store.patchDocument(path, fields("b")), error =>
    error instanceof DocumentStoreError && error.status === 413 && !error.message.includes("Failing row"));
  const saved = await store.getDocument(path);
  assert.equal(saved.updateTime, "1");
  assert.equal(saved.data.b0, undefined);
});
run("saving a message is atomic and duplicate retries do not increment message count", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  await store.createDocument(`${root}/conversations`, { title: "Fictional", messageCount: 0 }, "conversation");
  const message = { id: "message", conversationId: "conversation", role: "user", content: "Fictional test", timestamp: Date.now() };
  await Promise.all([saveMessageAtomically(store, message), saveMessageAtomically(store, message)]);
  assert.equal((await store.getDocument(`${root}/conversations/conversation`)).data.messageCount, 1);
  assert.equal((await store.list(`${root}/conversations/conversation/messages`)).length, 1);
});
run("a conversation update failure rolls back the message insert", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  await store.createDocument(`${root}/conversations`, { messageCount: 0 }, "conversation");
  const patch = DocumentStore.prototype.patchDocument;
  try {
    DocumentStore.prototype.patchDocument = async function(path, ...args) {
      if (path === `${root}/conversations/conversation`) throw new Error("Forced metadata failure.");
      return patch.call(this, path, ...args);
    };
    await assert.rejects(saveMessageAtomically(store, { id: "message", conversationId: "conversation", role: "user", content: "Fictional" }), /Forced/);
  } finally { DocumentStore.prototype.patchDocument = patch; }
  assert.equal(await store.getDocument(`${root}/conversations/conversation/messages/message`), null);
  assert.equal((await store.getDocument(`${root}/conversations/conversation`)).data.messageCount, 0);
});
run("Radar task, audit receipt and resolution commit once with a deterministic id", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  await store.createDocument(`${root}/openLoops`, { title: "Call fictional supplier", status: "open", priority: "high" }, "loop");
  assert.equal(await makeTaskAtomically(store, "loop"), "radar-task-loop");
  assert.equal(await makeTaskAtomically(store, "loop"), "radar-task-loop");
  assert.equal((await store.list(`${root}/records`)).length, 1);
  assert.equal((await store.list(`${root}/events`)).length, 1);
  assert.equal((await store.getDocument(`${root}/openLoops/loop`)).data.status, "resolved");
});
run("Radar resolution failure rolls back both the task and audit insert", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  await store.createDocument(`${root}/openLoops`, { title: "Fictional", status: "open" }, "loop");
  const patch = DocumentStore.prototype.patchDocument;
  try {
    DocumentStore.prototype.patchDocument = async function(path, ...args) {
      if (path === `${root}/openLoops/loop`) throw new Error("Forced resolution failure.");
      return patch.call(this, path, ...args);
    };
    await assert.rejects(makeTaskAtomically(store, "loop"), /Forced/);
  } finally { DocumentStore.prototype.patchDocument = patch; }
  assert.equal((await store.list(`${root}/records`)).length, 0);
  assert.equal((await store.list(`${root}/events`)).length, 0);
  assert.equal((await store.getDocument(`${root}/openLoops/loop`)).data.status, "open");
});
run("tool retries produce one task and one durable Action Ledger receipt", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  const executor = new ToolExecutor({ uid: store.userId, store, conversationId: "fictional" });
  const call = { callId: "stable-tool-call", name: "create_task",
    arguments: { title: "Fictional retry test", dueDate: null, priority: "normal", projectName: null, notes: null } };
  const first = await executor.execute(call);
  const again = await new ToolExecutor({ uid: store.userId, store, conversationId: "fictional" }).execute(call);
  assert.equal(first.receipt.status, "done");
  assert.deepEqual(again, first);
  assert.equal((await store.list(`${root}/records`)).length, 1);
  assert.equal((await store.list(`${root}/events`)).length, 1);
});
run("chat claims reject concurrent duplicates and replay completed tool replies without acting twice", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  const cookie = await signIn(store);
  const { openai } = await import("../../lib/ai.ts");
  const original = openai.responses.create;
  let calls = 0;
  let entered, release;
  const enteredPromise = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  openai.responses.create = async () => {
    calls++;
    if (calls === 1) {
      entered(); await gate;
      return { output: [{
        type: "function_call", call_id: "chat-contract-tool", name: "create_task",
        arguments: JSON.stringify({ title: "Fictional chat retry task", dueDate: null, priority: "normal", projectName: null, notes: null }),
      }] };
    }
    return { output_text: "The fictional task was created." };
  };
  try {
    const body = { message: "Create one fictional task for this contract test.", enableTools: true,
      conversationId: "fictional", requestId: `chat-${Date.now()}-${randomUUID()}`, memoryEnabled: false };
    const first = request("/chat", "POST", body, cookie);
    await Promise.race([enteredPromise, new Promise((_, reject) => setTimeout(() => reject(new Error("Chat never reached the mocked model.")), 5000))]);
    assert.equal((await request("/chat", "POST", body, cookie)).status, 409);
    release();
    const firstResponse = await first;
    assert.equal(firstResponse.status, 200);
    const expected = await firstResponse.json();
    const replay = await request("/chat", "POST", body, cookie);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), expected);
    assert.equal(calls, 2, "Only the initial model call and its tool follow-up may run.");
    assert.equal((await store.list(`${root}/records`)).length, 1);
    assert.equal((await store.list(`${root}/events`)).length, 1);
  } finally { release(); openai.responses.create = original; }
});
run("a retryable chat provider failure can be reclaimed once and then cached", async () => {
  const store = fixture(), cookie = await signIn(store);
  const { openai } = await import("../../lib/ai.ts");
  const original = openai.responses.create;
  let calls = 0;
  let offline = true;
  openai.responses.create = async () => {
    calls++;
    if (offline) throw new Error("Fictional offline provider.");
    return { output_text: "Fictional recovered response." };
  };
  try {
    const body = { message: "Fictional retry contract message.", memoryEnabled: false, requestId: `chat-${Date.now()}-${randomUUID()}` };
    assert.equal((await request("/chat", "POST", body, cookie)).status, 503);
    offline = false;
    assert.equal((await request("/chat", "POST", body, cookie)).status, 200);
    assert.equal((await request("/chat", "POST", body, cookie)).status, 200);
    assert.equal(calls, 5);
  } finally { openai.responses.create = original; }
});
test("document value limits, document cap and unsafe keys are enforced", () => {
  assert.equal(normalizeDocument({ text: "a".repeat(30_000) }).text.length, 20_000);
  assert.equal(normalizeDocument({ values: Array(300).fill(1) }).values.length, 200);
  assert.throws(() => normalizeDocument(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`key${i}`, "x".repeat(20_000)]))), error => error instanceof DocumentStoreError && error.status === 413);
  assert.throws(() => normalizeDocument(JSON.parse('{"__proto__":{}}')), /Invalid document key/);
});
test("development test sign-in cannot be enabled in production or a published app", () => {
  const env = { NODE_ENV: process.env.NODE_ENV, ENABLE_DEV_TEST_AUTH: process.env.ENABLE_DEV_TEST_AUTH, REPLIT_DEPLOYMENT: process.env.REPLIT_DEPLOYMENT };
  try {
    process.env.ENABLE_DEV_TEST_AUTH = "true";
    process.env.NODE_ENV = "production";
    assert.equal(devTestAuthEnabled(), false);
    assert.throws(() => createDevSession("test_fictional"), /disabled/);
    process.env.NODE_ENV = "development"; process.env.REPLIT_DEPLOYMENT = "1";
    assert.equal(devTestAuthEnabled(), false);
    assert.throws(() => createDevSession("test_fictional"), /disabled/);
  } finally {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
