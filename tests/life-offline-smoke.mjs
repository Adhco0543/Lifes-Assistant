import assert from "node:assert/strict";
import { globSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright-core";

const base = new URL(process.env.APP_TEST_URL || "http://127.0.0.1:80").origin;
assert.ok(!process.env.REPLIT_DEPLOYMENT && process.env.NODE_ENV !== "production");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname) || new URL(base).hostname.endsWith(".replit.dev"));
const browser = await chromium.launch({ executablePath: globSync("/nix/store/*playwright-browsers*/chromium-*/chrome-linux/chrome")[0], args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 360, height: 520 }, isMobile: true, hasTouch: true });
const page = await context.newPage(), uid = `test_life_network_${Date.now()}`;
const errors = [];
page.on("pageerror", error => errors.push(error.message));
mkdirSync("generated-artifacts/stage3", { recursive: true });
async function listRecord() {
  const response = await context.request.get(base + "/api/life?kind=list");
  assert.equal(response.status(), 200);
  return (await response.json()).records.find(record => record.data.title === "Network groceries");
}
async function lists() {
  const menu = page.getByRole("button", { name: "Open menu", exact: true });
  if (await menu.isVisible() && !(await page.locator(".sidebar").getAttribute("class")).includes("open")) await menu.click();
  await page.locator(".sidebar button").filter({ hasText: /Lists$/ }).click();
  await page.getByRole("button", { name: /Network groceries/ }).click();
}
try {
  await page.route("**/api/chat", route => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"Fictional UI-test AI outage. No AI call was made."}' }));
  const login = await context.request.post(base + "/api/dev/sign-in", { data: { userId: uid } });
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
  const created = await context.request.post(base + "/api/life/command", { data: {
    requestId: randomUUID(), action: "list.save",
    payload: { title: "Network groceries", category: "grocery", items: [{ id: randomUUID(), label: "Milk", quantity: 1, unit: "bottle" }] },
  } });
  assert.equal(created.status(), 200);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("life-workspace-changed")));
  await lists();
  let droppedId;
  await page.route("**/api/life/command", async route => {
    droppedId = route.request().postDataJSON().requestId;
    const committed = await route.fetch();
    assert.equal(committed.status(), 200);
    await route.abort("failed"); // The server committed, but the browser never got its receipt.
  });
  await page.getByRole("textbox", { name: "Quick add item", exact: true }).fill("Eggs");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.locator(".lf-pending").waitFor();
  await page.getByRole("region", { name: "Changes awaiting confirmation", exact: true }).getByText(/may already be saved/).waitFor();
  const committed = await listRecord();
  assert.equal(committed.data.items.filter(item => item.label === "Eggs").length, 1);
  const pending = await page.evaluate(uid => JSON.parse(localStorage.getItem(`life-pending-commands:${uid}`)), uid);
  assert.equal(pending[0].requestId, droppedId);
  await page.unroute("**/api/life/command");
  await page.reload(); await page.locator(".sidebar").waitFor({ state: "attached" }); await lists();
  await page.locator(".lf-pending").waitFor();
  const replay = page.waitForResponse(response => new URL(response.url()).pathname === "/api/life/command");
  await page.locator(".lf-pending").getByRole("button", { name: "Retry", exact: true }).click();
  assert.equal((await replay).request().postDataJSON().requestId, droppedId);
  await page.locator(".lf-pending").waitFor({ state: "hidden" });
  const confirmed = await listRecord();
  assert.equal(confirmed.version, committed.version, "Retry must replay, not write a second version");
  assert.equal(confirmed.data.items.filter(item => item.label === "Eggs").length, 1);

  await context.setOffline(true);
  await page.getByRole("checkbox", { name: /Check Milk/i }).click();
  await page.locator(".lf-pending").waitFor();
  assert.equal((await listRecord()).data.items.find(item => item.label === "Milk").checked, false);
  await context.setOffline(false);
  await page.reload(); await page.locator(".sidebar").waitFor({ state: "attached" }); await lists();
  assert.equal((await listRecord()).data.items.find(item => item.label === "Milk").checked, false, "Reconnect/reload must not silently send");
  await page.locator(".lf-pending").getByRole("button", { name: "Retry", exact: true }).click();
  await page.locator(".lf-pending").waitFor({ state: "hidden" });
  assert.equal((await listRecord()).data.items.find(item => item.label === "Milk").checked, true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: "generated-artifacts/stage3/lists-phone.jpg" });
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.screenshot({ path: "generated-artifacts/stage3/lists-desktop.jpg" });
  assert.deepEqual(errors, []);
  console.log("PASS: lost-after-commit reply replays the same request after reload; one item/version, offline check stays unsent until explicit Retry; 360x520 and 1280x560 render.");
} finally {
  await context.setOffline(false);
  await context.request.delete(base + "/api/account", { data: { confirmation: "DELETE MY ACCOUNT" } }).catch(() => {});
  await context.close(); await browser.close();
}
