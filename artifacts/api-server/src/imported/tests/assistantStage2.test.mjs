import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import OpenAI from "openai";
import { DocumentStore } from "../../lib/document-store.ts";
import { reserveUsage, usageSnapshot, isOwnerEmail } from "../../lib/usage.ts";
import { retrieveRecall } from "../../lib/recall.ts";
import { profileFromClerk, verifiedProfile } from "../../lib/verified-profile.ts";
import { responseSources } from "../../lib/chat-stream.ts";
import { patchRadarLoop, sweepUser } from "../app/api/cron/life-radar/route.ts";
import { createSourceLoop } from "../../lib/radar-loop-store.ts";
import { openai } from "../../lib/ai.ts";

const safe = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== "production" && !process.env.REPLIT_DEPLOYMENT;
const run = (name, fn) => test(name, { skip: !safe }, fn);
const owners = [];
const originalFetch = globalThis.fetch;
const originalCreate = openai.responses.create;
const originalSdkFetch = openai.fetch;
const savedEnv = { ...process.env };
let pool, server, base;
function fixture() {
  const uid = `test_db_${randomUUID().replaceAll("-", "")}`;
  owners.push(uid); return new DocumentStore(uid);
}
const user = store => ({ uid: store.userId, owner: false, identitySource: "development" });
const result = (text = "A fictional answer.", extra = {}) => ({
  model: "gpt-6.2-astra", output_text: text, output: [],
  usage: { input_tokens: 7, output_tokens: 3 }, ...extra,
});
function provider(fn) {
  openai.responses.create = async (payload, options) => {
    const response = await fn(payload, options);
    if (!payload.stream) return response;
    if (response?.[Symbol.asyncIterator]) return response;
    return (async function* () {
      if (response.output_text) yield { type: "response.output_text.delta", delta: response.output_text };
      yield { type: "response.completed", response };
    })();
  };
}
async function request(store, path, body, method = "POST") {
  const { createDevSession } = await import("../../lib/request-session.ts");
  return fetch(base + path, { method, headers: {
    Cookie: `life_dev_session=${createDevSession(store.userId)}`,
    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const chatBody = (extra = {}) => ({
  requestId: `chat-${Date.now()}-${randomUUID()}`, message: "A fictional test question.",
  memoryEnabled: false, ...extra,
});
function frames(text) {
  return text.split("\n\n").filter(frame => frame.startsWith("data: ")).map(frame => JSON.parse(frame.slice(6)));
}
async function until(check) {
  for (let attempt = 0; attempt < 100; attempt++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  assert.fail("The isolated operation did not finish.");
}
before(async () => {
  if (!safe) return;
  ({ pool } = await import("@workspace/db"));
  process.env.NODE_ENV = "development"; process.env.ENABLE_DEV_TEST_AUTH = "true";
  openai.fetch = async () => { throw new Error("Remote SDK transport is disabled in contract tests."); };
  globalThis.fetch = (url, options) => {
    assert.equal(new URL(url).hostname, "127.0.0.1", "Contract tests must not contact remote services.");
    return originalFetch(url, options);
  };
  const { default: app } = await import("../../app.ts");
  server = await new Promise(resolve => { const running = app.listen(0, "127.0.0.1", () => resolve(running)); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
afterEach(() => {
  openai.responses.create = originalCreate;
  for (const key of Object.keys(process.env)) if (!(key in savedEnv) && key !== "NODE_ENV" && key !== "ENABLE_DEV_TEST_AUTH") delete process.env[key];
  for (const [key, value] of Object.entries(savedEnv)) if (!["NODE_ENV", "ENABLE_DEV_TEST_AUTH"].includes(key)) process.env[key] = value;
});
after(async () => {
  globalThis.fetch = originalFetch;
  openai.fetch = originalSdkFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  if (pool) {
    assert.ok(owners.every(uid => /^test_db_[a-f0-9]+$/.test(uid)));
    for (const table of ["user_documents", "assistant_usage", "assistant_allowances"]) {
      await pool.query(`DELETE FROM ${table} WHERE user_id=ANY($1::text[])`, [owners]);
    }
    await pool.end();
  }
  for (const key of ["NODE_ENV", "ENABLE_DEV_TEST_AUTH"]) {
    if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key];
  }
});

run("new settings, cancellation, allowance and Radar routes require a session", async () => {
  for (const [path, method] of [["/assistant/settings", "GET"], ["/assistant/settings", "PATCH"],
    ["/assistant/allowances", "PATCH"], ["/chat/cancel", "POST"], ["/workspace/radar-refresh", "POST"]]) {
    const response = await fetch(base + path, { method });
    assert.equal(response.status, 401, path);
  }
});
run("streaming delivers deltas, sources and one cached final result", async () => {
  const store = fixture(); let calls = 0;
  provider(() => { calls++; return result("Live fictional answer.", { output: [{ type: "message", content: [{ type: "output_text", text: "Live fictional answer.", annotations: [
    { type: "url_citation", title: "Official fixture", url: "https://example.org/fixture" },
  ] }] }] }); });
  const body = chatBody({ stream: true });
  const response = await request(store, "/chat", body);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const events = frames(await response.text());
  assert.ok(events.some(event => event.type === "delta"));
  const completed = events.find(event => event.type === "done").data;
  assert.equal(completed.message, "Live fictional answer.");
  assert.equal(completed.sources[0].url, "https://example.org/fixture");
  const replay = await request(store, "/chat", body);
  assert.deepEqual(await replay.json(), completed);
  assert.equal(calls, 1);
  assert.equal((await usageSnapshot(user(store))).used.messages, 1);
});
run("Stop cancels upstream generation, caches partial text and persists the reply", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  await store.createDocument(`${root}/conversations`, { title: "Cancellation fixture", messageCount: 0 }, "cancel");
  let aborted = false;
  provider((_payload, options) => (async function* () {
    yield { type: "response.output_text.delta", delta: "Keep this partial text." };
    await new Promise(resolve => {
      if (options.signal.aborted) resolve();
      else options.signal.addEventListener("abort", resolve, { once: true });
    });
    aborted = true; throw new DOMException("Stopped", "AbortError");
  })());
  const body = chatBody({ stream: true, conversationId: "cancel" });
  const response = await request(store, "/chat", body);
  const reader = response.body.getReader();
  let text = "";
  while (!text.includes("Keep this partial text.")) text += new TextDecoder().decode((await reader.read()).value);
  assert.equal((await request(store, "/chat/cancel", { requestId: body.requestId })).status, 200);
  for (;;) { const chunk = await reader.read(); if (chunk.done) break; text += new TextDecoder().decode(chunk.value); }
  const completed = frames(text).find(event => event.type === "done").data;
  assert.equal(aborted, true); assert.equal(completed.cancelled, true);
  assert.equal(completed.message, "Keep this partial text.");
  assert.equal((await (await request(store, "/chat", body)).json()).message, completed.message);
  const messages = await store.list(`${root}/conversations/cancel/messages`);
  assert.equal(messages.length, 1); assert.equal(messages[0].data.content, completed.message);
});
run("a dropped stream finishes once; retry cannot duplicate a committed tool action", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  let release; const gate = new Promise(resolve => { release = resolve; }); let calls = 0;
  provider(() => {
    calls++;
    if (calls === 1) return result("", { output: [{ type: "function_call", call_id: "stable-stage2-call",
      name: "create_task", arguments: JSON.stringify({ title: "One dropped-stream task", dueDate: null, priority: "normal", projectName: null, notes: null }) }] });
    return (async function* () {
      yield { type: "response.output_text.delta", delta: "Task saved." };
      await gate;
      yield { type: "response.completed", response: result("Task saved.") };
    })();
  });
  const body = chatBody({ stream: true, enableTools: true, conversationId: "fixture" });
  try {
    const response = await request(store, "/chat", body);
    const reader = response.body.getReader();
    let text = "";
    while (!text.includes("Task saved.")) text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    release();
    await until(async () => (await store.getDocument(`${root}/chatRequests/${body.requestId}`))?.data.status === "completed");
    const replay = await request(store, "/chat", body);
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).actions[0].status, "done");
    assert.equal(calls, 2);
    assert.equal((await store.list(`${root}/records`)).length, 1);
    assert.equal((await store.list(`${root}/events`)).length, 1);
  } finally { release(); }
});
run("an interrupted tool follow-up resumes exact call IDs rather than repeating the write", async () => {
  const store = fixture(), root = `users/${store.userId}`; let first = true, recovered = false;
  provider(() => {
    if (first) { first = false; return result("", { output: [{ type: "function_call", call_id: "checkpoint-task",
      name: "create_task", arguments: JSON.stringify({ title: "Checkpoint task", dueDate: null, priority: "normal", projectName: null, notes: null }) }] }); }
    if (!recovered) throw new OpenAI.APIError(401, {}, "Private upstream detail", new Headers());
    return result("Recovered without another task.");
  });
  const body = chatBody({ enableTools: true, conversationId: "checkpoint" });
  assert.equal((await request(store, "/chat", body)).status, 503);
  recovered = true;
  const retry = await request(store, "/chat", body);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).actions[0].status, "done");
  assert.equal((await store.list(`${root}/records`)).length, 1);
  assert.equal((await store.list(`${root}/events`)).length, 1);
});
run("streaming unsupported upstream falls back to the non-streaming transport", async () => {
  const store = fixture(); let streams = 0, buffered = 0;
  openai.responses.create = async payload => {
    if (payload.stream) { streams++; throw new OpenAI.APIError(400, {}, "Unsupported stream", new Headers()); }
    buffered++; return result("Buffered fallback works.");
  };
  const response = await request(store, "/chat", chatBody({ stream: true }));
  assert.equal(response.status, 200);
  assert.equal(frames(await response.text()).find(event => event.type === "done").data.message, "Buffered fallback works.");
  assert.equal(streams, 1); assert.equal(buffered, 1);
});
run("a reply hitting the output limit carries a Continue marker", async () => {
  const store = fixture();
  provider(() => result("A useful partial answer.", { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }));
  const response = await request(store, "/chat", chatBody());
  assert.equal((await response.json()).incomplete, true);
});
run("server recall retrieves older evidence and never crosses account boundaries", async () => {
  const a = fixture(), b = fixture();
  for (const [store, text] of [[a, "The cobalt telescope arrives Friday."], [b, "Private cobalt telescope secret from B."]]) {
    const root = `users/${store.userId}`;
    await store.createDocument(`${root}/conversations`, { title: "Fictional telescope planning" }, "older");
    await store.createDocument(`${root}/conversations/older/messages`, { content: text, role: "user", timestamp: 1700000000000 }, "evidence");
  }
  const recalled = await retrieveRecall(a.userId, "cobalt telescope");
  assert.match(recalled.context, /arrives Friday/); assert.match(recalled.context, /2023-11-14/);
  assert.match(recalled.context, /Fictional telescope planning/); assert.doesNotMatch(recalled.context, /secret from B/);
});
run("saved memory considers 100 records, retrieves 500-character excerpts and respects server pause/forget", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  for (let index = 0; index < 100; index++) await store.createDocument(`${root}/records`, { kind: "memory", data: { text: index === 0 ? "Cobalt telescope " + "x".repeat(600) : `Fictional preference ${index}` } }, `memory-${index}`);
  let recalled = await retrieveRecall(store.userId, "cobalt telescope");
  assert.equal(recalled.memories[0].length, 500);
  assert.match(recalled.memories[0], /^Cobalt/);
  await store.deleteDocument(`${root}/records/memory-0`);
  recalled = await retrieveRecall(store.userId, "cobalt telescope");
  assert.equal(recalled.memories.some(item => item.startsWith("Cobalt")), false);
  await store.patchDocument(`${root}/drafts/assistant-preferences`, { data: { memoryEnabled: false } });
  assert.deepEqual(await retrieveRecall(store.userId, "cobalt"), { paused: true, context: "", memories: [] });
});
run("browser-provided memories cannot override a server-side pause", async () => {
  const store = fixture();
  await store.patchDocument(`users/${store.userId}/drafts/assistant-preferences`, { data: { memoryEnabled: false } });
  let prompt = "";
  provider(payload => { prompt = payload.instructions; return result(); });
  await request(store, "/chat", chatBody({ memoryEnabled: true, persistentMemory: ["Injected secret memory"], recentConversationContext: "Injected transcript" }));
  assert.doesNotMatch(prompt, /Injected secret memory|Injected transcript/);
});
run("web search preference is server-owned per account and suppresses the provider tool", async () => {
  const store = fixture(); let tools;
  await request(store, "/assistant/settings", { webSearchEnabled: false }, "PATCH");
  provider(payload => { tools = payload.tools; return result(); });
  assert.equal((await request(store, "/chat", chatBody({ enableTools: true, webSearchEnabled: true }))).status, 200);
  assert.equal(tools.some(tool => tool.type === "web_search"), false);
});
run("burst limits are per user and endpoint", async () => {
  const a = fixture(), b = fixture(); process.env.AI_CHAT_BURST = "2";
  await reserveUsage(user(a), "chat"); await reserveUsage(user(a), "chat");
  await assert.rejects(reserveUsage(user(a), "chat"), error => error.status === 429);
  await reserveUsage(user(b), "chat"); await reserveUsage(user(a), "radar");
});
run("per-minute limits count older requests outside the burst window", async () => {
  const store = fixture(); process.env.AI_CHAT_PER_MINUTE = "2"; process.env.AI_CHAT_BURST = "10";
  await reserveUsage(user(store), "chat"); await reserveUsage(user(store), "chat");
  await pool.query("UPDATE assistant_usage SET created_at=now()-interval '20 seconds' WHERE user_id=$1", [store.userId]);
  await assert.rejects(reserveUsage(user(store), "chat"), error => error.status === 429);
});
run("daily message and attachment allowances are atomic and persist per account", async () => {
  const store = fixture();
  await pool.query("INSERT INTO assistant_allowances(user_id,daily_messages,daily_attachments) VALUES($1,2,1)", [store.userId]);
  await reserveUsage(user(store), "chat", 1);
  await assert.rejects(reserveUsage(user(store), "transcription", 1), error => error.status === 429);
  const attempts = await Promise.allSettled([reserveUsage(user(store), "chat"), reserveUsage(user(store), "radar")]);
  assert.equal(attempts.filter(item => item.status === "fulfilled").length, 1);
  assert.equal((await usageSnapshot(user(store))).used.messages, 2);
});
run("verified owners are exempt but fictional sessions cannot forge an exemption", async () => {
  const store = fixture(); process.env.AI_DAILY_MESSAGES = "0";
  await reserveUsage({ uid: store.userId, owner: true }, "chat", 10);
  const response = await request(store, "/chat", chatBody({ owner: true, email: "owner@example.invalid" }));
  assert.equal(response.status, 429);
  assert.equal((await request(store, "/assistant/allowances", { userId: store.userId, dailyMessages: 999, dailyAttachments: 999 }, "PATCH")).status, 403);
});
run("owner email matching requires the verified primary email, never a browser claim", async () => {
  process.env.OWNER_EMAIL = "owner@example.invalid";
  const source = { id: "user_fixture", firstName: "Fictional", lastName: "Owner", username: null, primaryEmailAddressId: "primary", createdAt: 1,
    emailAddresses: [{ id: "primary", emailAddress: "owner@example.invalid", verification: { status: "unverified" } },
      { id: "secondary", emailAddress: "owner@example.invalid", verification: { status: "verified" } }] };
  assert.equal(profileFromClerk(source, null).owner, false);
  source.emailAddresses[0].verification.status = "verified";
  const verified = profileFromClerk(source, null);
  assert.equal(verified.owner, true); assert.equal(verified.email, "owner@example.invalid");
  assert.equal(verified.displayName, "Fictional Owner");
  assert.equal(isOwnerEmail("OWNER@example.invalid", true), true);
  assert.equal(isOwnerEmail("owner@example.invalid", false), false);
});
run("first registered Clerk identity is exempt when no owner override is configured", async () => {
  delete process.env.OWNER_EMAIL;
  const source = { id: "user_first", firstName: "First", lastName: null, username: null, primaryEmailAddressId: null, createdAt: 1, emailAddresses: [] };
  assert.equal(profileFromClerk(source, "user_first").owner, true);
  assert.equal(profileFromClerk(source, "user_other").owner, false);
});
run("trusted Clerk profile metadata is stored and refreshed when verified email/name change", async () => {
  const store = fixture();
  process.env.OWNER_EMAIL = "first@example.invalid";
  const profile = { id: store.userId, firstName: "First", lastName: "Fixture", username: null, primaryEmailAddressId: "email", createdAt: 1,
    emailAddresses: [{ id: "email", emailAddress: "first@example.invalid", verification: { status: "verified" } }] };
  let reads = 0;
  const client = { users: { getUser: async uid => { assert.equal(uid, store.userId); reads++; return structuredClone(profile); } } };
  assert.equal((await verifiedProfile(store.userId, client)).owner, true);
  profile.firstName = "Changed";
  profile.emailAddresses[0].emailAddress = "changed@example.invalid";
  const now = Date.now;
  try {
    Date.now = () => now() + 61_000;
    assert.equal((await verifiedProfile(store.userId, client)).owner, false);
  } finally { Date.now = now; }
  const stored = await store.getDocument(`users/${store.userId}`);
  assert.equal(stored.data.email, "changed@example.invalid");
  assert.equal(stored.data.displayName, "Changed Fixture");
  assert.equal(reads, 2);
});
run("profile REST writes cannot spoof the verified email or name", async () => {
  const store = fixture();
  await request(store, "/documents", { collectionPath: "profile", docId: "root", data: { email: "forged@example.invalid", displayName: "Forged", emailVerified: true } }, "PATCH");
  const profile = await store.getDocument(`users/${store.userId}`);
  assert.equal(profile.data.email, `${store.userId}@example.invalid`);
  assert.equal(profile.data.emailVerified, false);
  assert.equal(profile.data.displayName, "Test User");
});
run("Radar scans beyond 200 records and repeated scans do not duplicate source loops", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  await store.patchDocument(root, { profile: {} });
  for (let index = 0; index < 205; index++) await store.createDocument(`${root}/records`, { kind: "note", data: { content: "Fictional filler" }, updatedAt: Date.now() }, `a-${String(index).padStart(3, "0")}`);
  await store.createDocument(`${root}/records`, { kind: "task", data: { title: "Old overdue fixture task", status: "open", dueDate: "2020-01-01" }, updatedAt: 1 }, "z-overdue");
  assert.equal(await sweepUser(store.userId, true, "UTC", true), true);
  assert.equal(await sweepUser(store.userId, true, "UTC", true), true);
  const loops = await store.list(`${root}/openLoops`, 200);
  assert.equal(loops.filter(loop => loop.data.sourceId === "z-overdue").length, 1);
});
run("concurrent source-loop creation preserves a legacy loop and its snooze", async () => {
  const store = fixture(), root = `users/${store.userId}`;
  await store.createDocument(`${root}/openLoops`, { source: "task", sourceId: "source", status: "snoozed", snoozedUntil: 9999999999999 }, "legacy");
  const ids = await Promise.all(Array.from({ length: 4 }, () => createSourceLoop(store, { source: "task", sourceId: "source", status: "open" })));
  assert.deepEqual(ids, ["legacy", "legacy", "legacy", "legacy"]);
  assert.equal((await store.getDocument(`${root}/openLoops/legacy`)).data.status, "snoozed");
});
run("a stale Radar snapshot cannot undo a newer snooze or resolution", async () => {
  const store = fixture(), path = `users/${store.userId}/openLoops/race`;
  await store.patchDocument(path, { status: "open" });
  const original = await store.getDocument(path);
  await store.patchDocument(path, { status: "snoozed", snoozedUntil: 9999999999999 });
  await patchRadarLoop(store, "race", { status: "resolved" }, original.updateTime);
  assert.equal((await store.getDocument(path)).data.status, "snoozed");
  await store.patchDocument(path, { status: "resolved" });
  await patchRadarLoop(store, "race", { status: "open" }, original.updateTime);
  assert.equal((await store.getDocument(path)).data.status, "resolved");
});
run("Radar re-reads a compare-and-swap conflict without overwriting the user's choice", async () => {
  const store = fixture(), path = `users/${store.userId}/openLoops/conflict`;
  await store.patchDocument(path, { status: "open" });
  const original = store.patchDocument.bind(store); let injected = false;
  store.patchDocument = async (target, data, version) => {
    if (!injected) { injected = true; await original(target, { status: "resolved" }); }
    return original(target, data, version);
  };
  await patchRadarLoop(store, "conflict", { status: "snoozed" });
  assert.equal(injected, true); assert.equal((await store.getDocument(path)).data.status, "resolved");
});
run("upstream authentication failures return a private 503, not a user-session 401", async () => {
  const store = fixture();
  provider(() => { throw new OpenAI.APIError(401, {}, "Private provider authentication detail", new Headers()); });
  const response = await request(store, "/chat", chatBody({ stream: true }));
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /Private provider/);
});
run("oversized attachments return 413 and the actual 2.4 MB limit", async () => {
  const store = fixture();
  const response = await request(store, "/chat", chatBody({ attachments: [{ name: "fixture.png", type: "image/png", size: 2400001, dataUrl: "data:image/png;base64,eA==" }] }));
  assert.equal(response.status, 413);
  assert.match(await response.text(), /2\.4 MB/);
});
run("database outages return a safe 503 rather than a sign-in error", async () => {
  const store = fixture(); const original = pool.query;
  pool.query = async () => { throw new Error("Private database detail"); };
  try {
    const response = await request(store, "/documents?collectionPath=records", undefined, "GET");
    assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /Private database/);
  } finally { pool.query = original; }
});
test("citation parsing rejects script URLs and embedded credentials", () => {
  assert.deepEqual(responseSources({ output: [{ content: [{ annotations: [
    { type: "url_citation", title: "Unsafe", url: "javascript:alert(1)" },
    { type: "url_citation", title: "Unsafe", url: "https://user:password@example.invalid/" },
  ] }] }] }), []);
});
