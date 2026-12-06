import assert from "node:assert/strict";
import { paceAiSmoke } from "./ai-smoke-pacing.mjs";
import { globSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { viewportScenarios, scenarioLabel, assertReachable, doubleText } from "./viewport-scenarios.mjs";

const base = new URL(process.env.APP_TEST_URL || "http://127.0.0.1:80").origin;
assert.ok(!process.env.REPLIT_DEPLOYMENT && process.env.NODE_ENV !== "production");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname) || new URL(base).hostname.endsWith(".replit.dev"));
const executablePath = globSync("/nix/store/*playwright-browsers*/chromium-*/chrome-linux/chrome")[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
mkdirSync("generated-artifacts/stage3", { recursive: true });
async function until(fn, message, timeout = 150000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 350)); }
  throw new Error(message);
}
async function navigate(page, name) {
  const open = page.getByRole("button", { name: "Open menu", exact: true });
  if (await open.isVisible() && !(await page.locator(".sidebar").getAttribute("class")).includes("open")) await open.click();
  await page.locator(".sidebar .nav-item").filter({ hasText: new RegExp(name, "i") }).first().click();
}
async function snapshot(context, kind) {
  const response = await context.request.get(base + "/api/life?kind=" + kind);
  assert.equal(response.status(), 200);
  return (await response.json()).records;
}
async function chat(page, message) {
  await paceAiSmoke();
  await navigate(page, "Chat");
  const input = page.locator("#message-input");
  await input.waitFor(); await until(() => input.isEnabled(), "Chat did not become ready");
  await input.fill(message);
  const response = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.message === message, { timeout: 150000 });
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const reply = await response;
  assert.equal(reply.status(), 200);
  const requestId = reply.request().postDataJSON().requestId;
  await page.waitForFunction(id => window.__stage3Replies?.some(reply => reply.id === id && reply.done), requestId, { timeout: 150000 });
  const outcome = await page.evaluate(id => window.__stage3Replies.find(reply => reply.id === id), requestId);
  assert.ok(!outcome.text.includes('"type":"error"'), "Assistant stream returned an error");
}
const homeOrders = {};
const contexts = new Set();
try {
  for (const [index, role] of ["Receptionist", "Carpenter"].entries()) {
    const context = await browser.newContext({ viewport: index ? { width: 1280, height: 560 } : { width: 390, height: 560 }, ...(index ? {} : { isMobile: true, hasTouch: true }) });
    const page = await context.newPage(), errors = [];
    await page.addInitScript(() => {
      const nativeFetch = window.fetch;
      window.__stage3Replies = [];
      window.fetch = async (...args) => {
        const response = await nativeFetch(...args);
        if (response.headers.get("content-type")?.includes("text/event-stream")) {
          const request = JSON.parse(args[1]?.body || "{}"), reply = { id: request.requestId, done: false, text: "" };
          window.__stage3Replies.push(reply);
          void response.clone().text().then(text => { reply.text = text; }).finally(() => { reply.done = true; });
        }
        return response;
      };
    });
    contexts.add(context);
    page.on("pageerror", error => errors.push(error.message));
    const login = await context.request.post(base + "/api/dev/sign-in", { data: { userId: `test_stage3_${role.toLowerCase()}_${Date.now()}` } });
    assert.equal(login.status(), 200); assert.equal((await login.json()).testOnly, true);
    await page.goto(base + "/onboarding");
    await page.getByRole("button", { name: /Mix of both/ }).click();
    await assertReachable(page.locator("footer .next")); await page.locator("footer .next").click();
    await page.getByRole("button", { name: role, exact: true }).click();
    const proposalResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/life/tailoring/propose");
    await page.getByRole("button", { name: "Suggest a setup", exact: true }).click();
    const proposal = await (await proposalResponse).json();
    assert.ok(["ai", "preset"].includes(proposal.source));
    assert.equal((await context.request.get(base + "/api/life")).status(), 200);
    assert.equal((await (await context.request.get(base + "/api/life")).json()).tailoring, null, "Proposal must not apply itself");
    await page.locator(".setup-content input[type=checkbox]").last().check();
    await page.getByRole("button", { name: "Use this setup", exact: true }).click();
    for (let step = 0; step < 8; step++) {
      const footer = page.locator("footer .next");
      if (!await footer.count()) break;
      const progress = await page.locator(".progress-row strong").textContent();
      await assertReachable(footer);
      const skip = page.getByRole("button", { name: "Skip question", exact: true });
      if (!await footer.isEnabled() && await skip.isVisible()) await skip.click();
      else await footer.click();
      await page.waitForFunction(old => !document.querySelector(".progress-row strong") || document.querySelector(".progress-row strong").textContent !== old, progress);
      if (await page.locator(".sidebar").count()) break;
    }
    await page.locator(".sidebar").waitFor({ state: "attached" });
    const accepted = await until(async () => (await (await context.request.get(base + "/api/life")).json()).tailoring, "Tailoring not persisted");
    assert.ok(accepted.confirmedAt);
    homeOrders[role] = accepted.toolOrder;
    await page.screenshot({ path: `generated-artifacts/stage3/${role}-home.jpg` });
    console.log(`PASS ${role}: reviewed ${proposal.source} proposal, not applied before confirmation; accepted tailored home persisted.`);
    if (!index) {
      await chat(page, 'Add milk and eggs to a new list named "Stage3 groceries". Use your list tool and save it now.');
      const groceries = await until(async () => (await snapshot(context, "list")).find(record => record.data.title === "Stage3 groceries" && record.data.items.length >= 2), "Grocery tool did not save both items");
      await until(() => page.locator("#message-input").isEnabled(), "Chat remained busy");
      await navigate(page, "Lists");
      await page.getByRole("button", { name: /Stage3 groceries/ }).first().click();
      await page.getByRole("checkbox", { name: /Check .*milk|Check .*eggs/i }).first().click();
      await until(async () => (await snapshot(context, "list")).find(record => record.id === groceries.id)?.data.items.some(item => item.checked), "Checked item did not persist");
      const exact = new Date(Date.now() - 60000).toISOString().slice(0, 16);
      await chat(page, `Set an in-app reminder called "Stage3 due now" for ${exact} in UTC, once. This time is intentionally just past so I can check the due banner now. Use set_reminder.`);
      const reminder = await until(async () => (await snapshot(context, "reminder")).find(record => record.data.title === "Stage3 due now"), "Reminder was not saved");
      const sweep = await context.request.post(base + "/api/life/reminders/sweep"); assert.equal(sweep.status(), 200);
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("life-workspace-changed")));
      await page.locator(".lf-banner").filter({ hasText: "Stage3 due now" }).waitFor({ timeout: 15000 });
      console.log("PASS real AI: grocery list saved and checked in UI; timed reminder saved and delivered to the in-app banner.");
      await chat(page, 'Propose a custom tracker called "Stage3 call-back log" with fields caller (text), forWhom (text), message (text), and calledBack (yes/no). Use propose_tracker; do not create it until I confirm.');
      await until(async () => (await (await context.request.get(base + "/api/life")).json()).trackerProposals.some(proposal => proposal.data.title === "Stage3 call-back log"), "Tracker proposal absent");
      await until(() => page.locator("#message-input").isEnabled(), "Chat busy");
      await navigate(page, "Trackers");
      await page.getByRole("button", { name: "Review", exact: true }).first().click();
      await page.getByRole("button", { name: "Review", exact: true }).last().click();
      await page.getByRole("button", { name: "Yes, create tracker", exact: true }).click();
      const tracker = await until(async () => (await snapshot(context, "tracker")).find(record => record.data.title === "Stage3 call-back log"), "Confirmed tracker not saved");
      await chat(page, `Log a fictional call in my confirmed tracker "${tracker.data.title}" (id ${tracker.id}) from Dr. Patel's office for Maria, message "Please call back before 3", calledBack false. Read its fields and use log_tracker_entry.`);
      await until(async () => (await snapshot(context, "tracker_entry")).find(record => record.data.trackerId === tracker.id && JSON.stringify(record.data.values).includes("Patel")), "Tracker tool entry absent");
      console.log("PASS real AI: proposed tracker required UI confirmation, then assistant logged a call in the confirmed tracker.");
      await navigate(page, "Reminders");
      for (const scenario of viewportScenarios) {
        await page.setViewportSize({ width: scenario.width, height: scenario.height });
        if (scenario.textZoom) await doubleText(page);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        assert.equal(overflow, false, scenarioLabel(scenario));
      }
      assert.ok(reminder.id);
    } else {
      await chat(page, 'Make and save a materials list called "Stage3 deck materials" for a 12x16 foot deck with joists at 16 inches on centre. Use manage_list. State the span/orientation, waste, fastening and safety assumptions, label all calculated quantities estimates to check before buying; no prices or engineering approval.');
      const materials = await until(async () => (await snapshot(context, "list")).find(record => record.data.title === "Stage3 deck materials"), "Materials list not saved");
      assert.equal(materials.data.isEstimate, true); assert.ok(materials.data.assumptions.length);
      await until(() => page.locator("#message-input").isEnabled(), "Chat busy");
      await navigate(page, "Lists"); await page.getByRole("button", { name: /Stage3 deck materials/ }).first().click();
      await page.getByRole("button", { name: /quote/i }).filter({ hasText: /quote/i }).last().click();
      const client = page.getByRole("textbox", { name: /Client/i });
      await client.fill("Fictional deck client");
      await page.getByRole("button", { name: /Create.*quote|Create.*draft/i }).last().click();
      await page.getByText(/Pricing required/i).first().waitFor({ timeout: 15000 });
      console.log("PASS real AI: estimated materials saved with assumptions; quote handoff required prices, not a fabricated zero-priced quote.");
    }
    assert.deepEqual(errors, [], "Browser runtime errors");
    const removed = await context.request.delete(base + "/api/account", { data: { confirmation: "DELETE MY ACCOUNT" } });
    assert.equal(removed.status(), 200);
    await context.close(); contexts.delete(context);
  }
  assert.notDeepEqual(homeOrders.Receptionist, homeOrders.Carpenter);
  console.log("PASS Stage3: receptionist and carpenter homes differ; real AI list/reminder/tracker tool flows and quote handoff verified. Push/email NOT verified.");
} catch (error) {
  for (const context of contexts) for (const page of context.pages()) {
    await page.screenshot({ path: "generated-artifacts/stage3/failure.jpg" }).catch(() => {});
    console.error((await page.locator("body").innerText()).slice(-2000));
  }
  throw error;
} finally {
  for (const context of contexts) {
    await context.request.delete(base + "/api/account", { data: { confirmation: "DELETE MY ACCOUNT" } }).catch(() => {});
    await context.close();
  }
  await browser.close();
}
