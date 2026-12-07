// Stage 4 signed-in smoke for the shipped features only: situation planner, Look it up,
// inventory and mail-app handoff. Uses a fictional development account and real Replit AI
// (two paced requests). Household routines, meal plans, appointments and the catch-up card
// are unshipped and must stay hidden unless VITE_BELLA_STAGE4_PREVIEW=true.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { globSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { paceAiSmoke } from "./ai-smoke-pacing.mjs";

const base = new URL(process.env.APP_TEST_URL || "http://127.0.0.1:80").origin;
assert.ok(!process.env.REPLIT_DEPLOYMENT && process.env.NODE_ENV !== "production");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname) || new URL(base).hostname.endsWith(".replit.dev"));
const executablePath = globSync("/nix/store/*playwright-browsers*/chromium-*/chrome-linux/chrome")[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
mkdirSync("generated-artifacts/stage4", { recursive: true });

const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
const page = await context.newPage(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const records = async kind => {
  const response = await context.request.get(base + "/api/life?kind=" + kind);
  assert.equal(response.status(), 200, `read ${kind}`);
  return (await response.json()).records;
};
const command = async (action, payload) => {
  const response = await context.request.post(base + "/api/life/command", { data: { requestId: randomUUID(), action, payload } });
  assert.equal(response.status(), 200, `${action}: ${await response.text()}`);
  return response.json();
};
async function until(fn, message, timeout = 150000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 350)); }
  throw new Error(message);
}
const nav = page => page.locator(".sidebar .nav-item");
async function navigate(name) {
  const item = nav(page).filter({ hasText: new RegExp(`^\\W*${name}$`) });
  if (!await item.count()) await page.locator(".sidebar .section-toggle").click();
  await item.first().click();
}

try {
  const login = await context.request.post(base + "/api/dev/sign-in", { data: { userId: `test_stage4_${Date.now()}` } });
  assert.equal(login.status(), 200); assert.equal((await login.json()).testOnly, true);
  await page.goto(base + "/onboarding");
  await page.getByRole("button", { name: /Mix of both/ }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  for (let step = 0; step < 8; step++) {
    const save = page.getByRole("button", { name: "Save and open Life’s Assistant", exact: true });
    if (await save.count()) { await save.click(); break; }
    const progress = await page.locator(".progress-row strong").textContent();
    const skip = page.getByRole("button", { name: "Skip question", exact: true });
    if (await skip.isEnabled()) await skip.click(); else await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.waitForFunction(previous => !document.querySelector(".progress-row strong") || document.querySelector(".progress-row strong").textContent !== previous, progress);
  }
  await page.locator(".sidebar").waitFor({ state: "attached" });
  if (!await nav(page).filter({ hasText: /Inventory$/ }).count()) await page.locator(".sidebar .section-toggle").click();
  const labels = (await nav(page).allTextContents()).map(text => text.trim());
  for (const shipped of ["Something came up", "Look it up", "Inventory"]) assert.ok(labels.some(label => label.endsWith(shipped)), `${shipped} missing from navigation`);
  for (const hidden of ["Household", "Appointments"]) assert.ok(!labels.some(label => label.endsWith(hidden)), `${hidden} must be hidden`);
  assert.equal(await page.getByRole("region", { name: "Gentle catch-up" }).count(), 0);
  console.log("PASS: shipped Stage 4 screens are in navigation; household, appointments and catch-up are hidden.");

  // Situation planner: a real AI proposal creates nothing until the person confirms.
  await navigate("Something came up");
  await page.getByTestId("input-situation").fill("A fictional family is moving to another apartment in the same city in six weeks.");
  await paceAiSmoke();
  await page.getByTestId("button-propose-situation").click();
  await page.getByTestId("button-accept-situation").waitFor({ timeout: 150000 });
  assert.equal((await records("project")).length, 0, "a proposal must not create a situation");
  assert.ok(await page.getByTestId("button-accept-situation").isDisabled(), "Create must wait for confirmation");
  await page.getByTestId("checkbox-confirm-situation").check();
  await page.getByTestId("button-accept-situation").click();
  await page.getByTestId("text-situation-name").waitFor({ timeout: 60000 });
  assert.equal((await records("project")).length, 1);
  await page.screenshot({ path: "generated-artifacts/stage4/situation.jpg" });
  console.log("PASS: situation plan proposed by real AI, created only after confirmation.");

  // Inventory: one step down reaches the reorder boundary.
  await command("inventory.save", { title: "Stage4 shelf", items: [{ label: "Screws", onHand: 6, unit: "boxes", reorderAt: 5, orderAmount: 4, supplier: "Fixture supply", cost: null, location: "Shelf A" }] });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("life-workspace-changed")));
  await navigate("Inventory");
  await page.getByRole("button", { name: /Stage4 shelf/ }).first().click();
  await page.getByRole("button", { name: "Remove one Screws", exact: true }).click();
  await until(async () => (await records("inventory"))[0]?.data.items[0].onHand === 5, "stock adjustment did not save");
  // Right after a save the card says "Saved"; the low-stock styling marks the reorder boundary.
  await page.locator(".s4-inv-card.low").filter({ hasText: "Screws" }).waitFor();
  assert.equal((await records("inventory_adjustment")).length, 1);
  console.log("PASS: inventory adjustment saved once and the item is flagged at its reorder point.");

  // Supplier draft, then mail-app handoff via Copy. Nothing is recorded as sent.
  await page.locator("label.lf-field select").filter({ has: page.locator("option", { hasText: "Fixture supply" }) }).selectOption("Fixture supply");
  await page.locator('label.lf-field input[type="email"][placeholder="orders@supplier.example"]').fill("orders@supplier.example");
  await page.getByTestId("button-order-email").click();
  // Other drafts (for example from the situation plan) can also be listed; use the supplier draft.
  const draft = page.locator(".lf-card").filter({ has: page.locator("h3", { hasText: "Order request: Stage4 shelf" }) });
  await draft.getByTestId("checkbox-approve-handoff").waitFor({ timeout: 60000 });
  await draft.getByTestId("button-method-copy").click();
  await draft.getByTestId("checkbox-approve-handoff").check();
  await draft.getByTestId("button-handoff").click();
  const handed = await until(async () => (await records("email_draft")).find(record => record.data.status === "handed_to_mail_app" && record.data.subject.startsWith("Order request")), "handoff was not recorded");
  assert.equal(handed.data.providerConfirmed, false);
  assert.notEqual(handed.data.status, "sent");
  // The reviewer re-mounts with the saved version, so its status chip carries the outcome.
  await draft.getByTestId("status-email-draft").filter({ hasText: "Bella cannot see whether it was sent" }).waitFor();
  await draft.getByTestId("button-mark-sent").click();
  await draft.getByTestId("button-confirm-sent").click();
  const marked = await until(async () => (await records("email_draft")).find(record => record.id === handed.id && record.data.status === "marked_sent_by_user"), "user-reported send was not recorded");
  assert.equal(marked.data.providerConfirmed, false);
  await page.screenshot({ path: "generated-artifacts/stage4/inventory-handoff.jpg" });
  console.log("PASS: supplier draft handed to clipboard; recorded as a handoff, then as user-reported sent; never provider-confirmed.");

  // Look it up: only retrieved passages render; every finding links to a retrieved source.
  await navigate("Look it up");
  await page.getByTestId("input-research-question").fill("What is the current federal minimum wage per hour in the United States?");
  await page.getByTestId("input-jurisdiction").fill("United States");
  await paceAiSmoke();
  const research = page.waitForResponse(response => new URL(response.url()).pathname === "/api/life/research", { timeout: 150000 });
  await page.getByTestId("button-lookup").click();
  const result = await (await research).json();
  await page.getByTestId("text-research-summary").waitFor({ timeout: 30000 });
  const shown = await page.locator('[data-testid^="card-finding-"]').count();
  assert.equal(shown, result.findings.length);
  for (const finding of result.findings) assert.ok(/^https:\/\//.test(finding.url) && finding.quote.length >= 25);
  await page.screenshot({ path: "generated-artifacts/stage4/lookup.jpg" });
  console.log(`PASS: Look it up showed ${shown} verified source passage(s); unconfirmed notes: ${result.unconfirmed.length}.`);
  assert.deepEqual(errors, [], "page errors");
} finally {
  await browser.close();
}
