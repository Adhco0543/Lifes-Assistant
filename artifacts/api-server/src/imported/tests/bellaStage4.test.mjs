import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DocumentStore } from "../../lib/document-store.ts";
import { lifeCommand, readLifeRecords } from "../../lib/life-service.ts";
import { accountKey, deleteAccountData, exportAccountData } from "../../lib/account-lifecycle.ts";
import { nextOccurrence } from "../../lib/life-validation.ts";
import { situationPreset } from "../../lib/stage4/proposals.ts";
import { enforceEvidence, publicResearchAddress, retrievePublicSource } from "../../lib/stage4/research.ts";
import { mailtoFor } from "../../lib/stage4/mail.ts";
import { sweepRoutines } from "../../lib/stage4/household.ts";
import { needsOrder } from "../../lib/stage4/schema.ts";

const safe = Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== "production" && !process.env.REPLIT_DEPLOYMENT;
const run = (name, fn) => test(name, { skip: !safe }, fn);
let pool;
const owners = [];
const fixture = () => { const uid = "test_db_" + randomUUID().replaceAll("-", ""); owners.push(uid); return new DocumentStore(uid); };
const records = async (store, kind) => {
  if (kind === "events") {
    const events = []; for await (const doc of store.allDocuments(`users/${store.userId}/events`)) events.push({ id: doc.id, data: doc.data });
    return events;
  }
  if (["task", "project"].includes(kind)) {
    const found = []; for await (const doc of store.allDocuments(`users/${store.userId}/records`)) if (doc.data.kind === kind) found.push({ id: doc.id, data: doc.data.data });
    return found;
  }
  return (await readLifeRecords(store, kind)).records;
};
const command = (store, action, payload, requestId = randomUUID()) => lifeCommand(store.userId, action, payload, requestId);
/** Household routines and meal plans are hidden by default; their tests opt in explicitly. */
const withPreview = fn => async () => {
  const previous = process.env.BELLA_STAGE4_PREVIEW;
  process.env.BELLA_STAGE4_PREVIEW = "true";
  try { await fn(); } finally { if (previous === undefined) delete process.env.BELLA_STAGE4_PREVIEW; else process.env.BELLA_STAGE4_PREVIEW = previous; }
};

before(async () => { if (safe) ({ pool } = await import("@workspace/db")); });
after(async () => {
  if (!pool) return;
  assert.ok(owners.every(uid => /^test_db_[a-f0-9]+$/.test(uid)));
  await pool.query("DELETE FROM user_documents WHERE user_id=ANY($1::text[])", [owners]);
  await pool.query("DELETE FROM account_deletion_guards WHERE account_key=ANY($1::text[])", [owners.map(accountKey)]);
  await pool.end();
});

run("situations are only created after confirmation and accept a partial plan idempotently", async () => {
  const store = fixture(), proposal = situationPreset("We are moving in six weeks.", "America/Chicago");
  const proposalId = "proposal_" + randomUUID().replaceAll("-", "");
  await store.patchDocument(`users/${store.userId}/drafts/${proposalId}`, { kind: "situation-proposal", data: proposal });
  await assert.rejects(command(store, "situation.accept", { proposalId, proposal, selectedIds: [proposal.items[0].id], confirmed: false }));
  assert.equal((await records(store, "task")).length, 0);
  assert.equal((await records(store, "project")).length, 0);
  const selectedIds = [proposal.items[0].id, proposal.items[1].id];
  const first = await command(store, "situation.accept", { proposalId, proposal, selectedIds, confirmed: true });
  assert.equal(first.result.created, 2);
  assert.equal((await records(store, "task")).length, 1);
  assert.equal((await records(store, "list")).length, 1);
  assert.equal((await records(store, "email_draft")).length, 0);
  const replay = await command(store, "situation.accept", { proposalId, proposal, selectedIds, confirmed: true });
  assert.equal(replay.result.replayed, true);
  assert.equal((await records(store, "project")).length, 1);
  assert.equal((await records(store, "events")).filter(record => record.data.eventName === "situation.item_created").length, 2);
});

run("a proposed situation cannot write a task when any later selected item is invalid", async () => {
  const store = fixture(), proposal = situationPreset("A fictional move.", "UTC"), proposalId = "proposal_" + randomUUID().replaceAll("-", "");
  await store.patchDocument(`users/${store.userId}/drafts/${proposalId}`, { kind: "situation-proposal", data: proposal });
  await assert.rejects(command(store, "situation.accept", { proposalId, proposal, selectedIds: [proposal.items[0].id, "not-in-plan"], confirmed: true }));
  assert.equal((await records(store, "task")).length, 0);
  assert.equal((await records(store, "project")).length, 0);
});

run("only exact retrieved source passages can become citations or summaries", () => {
  const source = { sourceId: "source-0", url: "https://www.usa.gov/fictional", title: "Official example", sourceType: "Official government / court source",
    sourceDate: "2026-01-01", text: "An exact sentence in a fictional official source is retained for this unit test." };
  const valid = enforceEvidence({ findings: [{ sourceId: "source-0", quote: source.text, url: "https://attacker.invalid", caseName: "Fictional v. Fake" }], summary: "An exact sentence in a fictional official source" }, [source]);
  assert.equal(valid.findings.length, 1);
  assert.equal(valid.findings[0].url, source.url, "model-provided URL must never override the retrieved source");
  assert.equal(valid.findings[0].quote, source.text);
  assert.equal(valid.summary, "An exact sentence in a fictional official source");
  const invented = enforceEvidence({ findings: [{ sourceId: "source-0", quote: "Fictional v. Unsupported, 999 U.S. 1 (2099) held a made-up rule." }], summary: "The made-up case controls this question." }, [source]);
  assert.equal(invented.findings.length, 0);
  assert.match(invented.summary, /directly checked source passages/);
  assert.ok(invented.unconfirmed.some(message => message.includes("unsupported citation")));
});

run("research source retrieval rejects private, HTTP and app-owned destinations before network access", async () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "169.254.1.2", "::1", "fc00::1", "192.0.2.1"]) assert.equal(publicResearchAddress(address), false, address);
  assert.equal(publicResearchAddress("8.8.8.8"), true);
  assert.equal(await retrievePublicSource("http://127.0.0.1/test", 0), null);
  assert.equal(await retrievePublicSource("https://lifes-assistant.replit.app/", 0), null);
});

run("mail-app handoff and user-reported send are never recorded as provider-sent", async () => {
  const store = fixture(), draft = { to: "recipient@example.invalid", subject: "Fictional update", body: "Review this draft.", tone: "professional" };
  const saved = await command(store, "email.save", draft);
  const handed = await command(store, "email.handoff", { draftId: saved.record.id, confirmed: true, method: "mailto" });
  assert.equal(handed.record.data.status, "handed_to_mail_app");
  assert.equal(handed.record.data.providerConfirmed, false);
  assert.equal(handed.result.sent, false);
  assert.match(handed.result.notice, /not verified as sent/);
  const marked = await command(store, "email.mark_sent", { draftId: saved.record.id, confirmed: true });
  assert.equal(marked.record.data.status, "marked_sent_by_user");
  assert.equal(marked.record.data.userReportedSent, true);
  assert.equal(marked.record.data.providerConfirmed, false);
  const copied = await command(store, "email.save", { ...draft, subject: "Copied update" });
  const copyHandoff = await command(store, "email.handoff", { draftId: copied.record.id, confirmed: true, method: "copy" });
  assert.equal(copyHandoff.record.data.status, "handed_to_mail_app");
  assert.equal(copyHandoff.record.data.handoffMethod, "copy");
  assert.equal(copyHandoff.record.data.providerConfirmed, false);
  assert.throws(() => mailtoFor({ to: "recipient@example.invalid\r\nBcc: bad@example.invalid", subject: "X", body: "Y" }));
  const long = mailtoFor({ ...draft, body: "x".repeat(2200) });
  assert.equal(long.url, null);
  assert.ok(long.copyText.includes("x".repeat(2200)));
});

run("inventory includes the reorder boundary, a replayed stock adjustment counts once, and a new low-stock episode reappears", async () => {
  const store = fixture(), saved = await command(store, "inventory.save", { title: "Fictional stock", items: [
    { label: "Screws", onHand: 6, unit: "boxes", reorderAt: 5, orderAmount: 4, supplier: "Fixture supply", cost: null, location: "Shelf A" },
  ] });
  const item = saved.record.data.items[0];
  assert.equal(needsOrder({ onHand: 5, reorderAt: 5 }), true);
  const downId = randomUUID(), down = await command(store, "inventory.adjust", { inventoryId: saved.record.id, itemId: item.id, delta: -1, reason: "Used one box", version: saved.record.version }, downId);
  const again = await command(store, "inventory.adjust", { inventoryId: saved.record.id, itemId: item.id, delta: -1, reason: "Used one box", version: saved.record.version }, downId);
  assert.equal(again.replayed, true);
  assert.equal((await records(store, "inventory_adjustment")).length, 1);
  assert.equal(down.record.data.items[0].onHand, 5);
  assert.equal(down.record.data.items[0].lowStockEpisode, 1);
  let loops = []; for await (const doc of store.allDocuments(`users/${store.userId}/openLoops`)) loops.push(doc);
  assert.equal(loops.filter(loop => loop.data.status === "open").length, 1);
  const restocked = await command(store, "inventory.adjust", { inventoryId: saved.record.id, itemId: item.id, delta: 1, reason: "Restocked", version: down.record.version });
  assert.equal(restocked.record.data.items[0].onHand, 6);
  loops = []; for await (const doc of store.allDocuments(`users/${store.userId}/openLoops`)) loops.push(doc);
  assert.equal(loops.filter(loop => loop.data.status === "open").length, 0);
  const lowAgain = await command(store, "inventory.adjust", { inventoryId: saved.record.id, itemId: item.id, delta: -1, reason: "Used one box", version: restocked.record.version });
  assert.equal(lowAgain.record.data.items[0].lowStockEpisode, 2);
  loops = []; for await (const doc of store.allDocuments(`users/${store.userId}/openLoops`)) loops.push(doc);
  assert.equal(loops.filter(loop => loop.data.status === "open").length, 1);
});

run("inventory is owner-isolated and count edits retain adjustment history", async () => {
  const a = fixture(), b = fixture(), saved = await command(a, "inventory.save", { title: "Owner A", items: [
    { id: "item-a", label: "Flour", onHand: 4, unit: "kg", reorderAt: 1, orderAmount: 5, supplier: "", cost: null, location: "" },
  ] });
  assert.equal((await records(b, "inventory")).length, 0);
  await assert.rejects(command(b, "inventory.adjust", { inventoryId: saved.record.id, itemId: "item-a", delta: -1, reason: "not owner" }));
  const edited = await command(a, "inventory.save", { id: saved.record.id, version: saved.record.version, title: "Owner A", items: [
    { ...saved.record.data.items[0], onHand: 3 },
  ] });
  assert.equal(edited.record.data.items[0].onHand, 3);
  const history = await records(a, "inventory_adjustment");
  assert.equal(history.length, 1);
  assert.equal(history[0].data.reason, "Count edited in inventory");
});

run("weekly meal plans make a deterministic aggregated grocery list", withPreview(async () => {
  const store = fixture(), plan = await command(store, "meal.save", { weekStart: "2026-12-07", days: [
    { day: "2026-12-07", meal: "Fictional meal one", servings: 2, ingredients: [{ label: "Rice", quantity: 1, unit: "kg", section: "Pantry" }] },
    { day: "2026-12-08", meal: "Fictional meal two", servings: 2, ingredients: [{ label: "Rice", quantity: 0.5, unit: "kg", section: "Pantry" }] },
  ] });
  const requestId = randomUUID(), first = await command(store, "meal.groceries", { mealPlanId: plan.record.id }, requestId);
  const replay = await command(store, "meal.groceries", { mealPlanId: plan.record.id }, requestId);
  assert.equal(replay.replayed, true);
  assert.equal((await records(store, "list")).length, 1);
  assert.equal(first.record.data.items[0].quantity, 1.5);
  assert.equal(first.record.data.isEstimate, true);
  assert.ok(first.record.data.assumptions.some(text => text.includes("allergies")));
}));

run("household routines reset once on due time and retain skipped items for catch-up", withPreview(async () => {
  const store = fixture(), yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 16);
  const saved = await command(store, "routine.save", { title: "Fictional morning routine", timeZone: "America/Los_Angeles", localDateTime: yesterday, repeat: "daily", weekDays: [],
    items: [{ id: "water", label: "Water plants", checked: false }, { id: "keys", label: "Find keys", checked: true }] });
  await store.patchDocument(`users/${store.userId}/records/${saved.record.id}`, { data: { ...saved.record.data, nextAt: Date.now() - 1000 } });
  const now = Date.now();
  await sweepRoutines(store.userId, now);
  await sweepRoutines(store.userId, now + 1000);
  const runs = await records(store, "routine_run"), current = (await records(store, "routine"))[0];
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].data.missed, ["Water plants"]);
  assert.ok(current.data.items.every(item => !item.checked));
  assert.ok(current.data.nextAt > now);
}));

run("unshipped household routines and meal plans are refused while the preview flag is off", async () => {
  assert.notEqual(process.env.BELLA_STAGE4_PREVIEW, "true");
  const store = fixture();
  await assert.rejects(command(store, "routine.save", { title: "Hidden", timeZone: "UTC", localDateTime: "2026-12-08T09:00", repeat: "daily", weekDays: [], items: [{ label: "Sweep", checked: false }] }), /not available yet/);
  await assert.rejects(command(store, "meal.save", { weekStart: "2026-12-07", days: [{ day: "2026-12-07", meal: "Simple", servings: 1, ingredients: [] }] }), /not available yet/);
  assert.deepEqual(await sweepRoutines(store.userId), { reset: 0 });
  assert.equal((await records(store, "routine")).length, 0);
});

run("new Stage 4 records are included in owner export and deletion", withPreview(async () => {
  const store = fixture();
  await command(store, "inventory.save", { title: "Export inventory", items: [{ label: "Bolts", onHand: 1, unit: "box", reorderAt: 2, orderAmount: 1, supplier: "", cost: null, location: "" }] });
  await command(store, "routine.save", { title: "Export routine", timeZone: "UTC", localDateTime: "2026-12-08T09:00", repeat: "daily", weekDays: [], items: [{ label: "Sweep", checked: false }] });
  await command(store, "meal.save", { weekStart: "2026-12-07", days: [{ day: "2026-12-07", meal: "Simple", servings: 1, ingredients: [] }] });
  await command(store, "email.save", { to: "a@example.invalid", subject: "Draft", body: "Review only.", tone: "brief" });
  let json = ""; await exportAccountData(store.userId, async part => { json += part; });
  for (const kind of ["inventory", "routine", "meal_plan", "email_draft"]) assert.ok(json.includes(`"${kind}"`), kind);
  await deleteAccountData({ uid: store.userId, email: "", displayName: "", emailVerified: false }, async () => {});
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM user_documents WHERE user_id=$1", [store.userId])).rows[0].n, 0);
}));

test("local-time recurrence keeps its wall clock over DST", () => {
  const daily = { localDateTime: "2026-03-07T09:00", timeZone: "America/Los_Angeles", repeat: "daily" };
  assert.equal(new Date(nextOccurrence(daily, Date.parse("2026-03-07T17:00Z"))).toISOString(), "2026-03-08T16:00:00.000Z");
});
