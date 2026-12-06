import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { chromium } from "playwright-core";
import { assertReachable, doubleText, scenarioLabel, viewportScenarios } from "./viewport-scenarios.mjs";

const base = new URL(process.env.APP_TEST_URL || "http://127.0.0.1:80").origin;
assert.ok(!process.env.REPLIT_DEPLOYMENT && process.env.NODE_ENV !== "production");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname) || new URL(base).hostname.endsWith(".replit.dev"));
const browser = await chromium.launch({ executablePath: globSync("/nix/store/*playwright-browsers*/chromium-*/chrome-linux/chrome")[0], args: ["--no-sandbox"] });
let steps = 0, actions = 0;
try {
  for (const scenario of viewportScenarios) {
    const label = scenarioLabel(scenario);
    const context = await browser.newContext({ viewport: { width: scenario.width, height: scenario.height }, isMobile: scenario.touch, hasTouch: scenario.touch });
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    // The layout test never spends AI usage or submits a real signup.
    await page.route("**/api/chat", route => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"Fictional layout test: AI not called."}' }));
    const zoom = async () => { if (scenario.textZoom) await doubleText(page); };
    for (const route of ["/sign-in", "/sign-up"]) {
      await page.goto(base + route);
      const primary = page.locator(".cl-formButtonPrimary").first();
      await primary.waitFor();
      await zoom();
      await assertReachable(primary, { scroll: true }); actions++;
      assert.equal(await primary.evaluate(element => element.closest(".auth-form-container").scrollTop >= 0), true);
      // Deliberately do not click: no real identity is submitted.
    }
    for (const route of ["/privacy", "/terms"]) {
      await page.goto(base + route); await page.locator(".legal-page").waitFor(); await zoom();
      await assertReachable(page.locator(".legal-page nav a").last(), { scroll: true }); actions++;
      assert.ok(await page.locator(".legal-page").evaluate(element => element.scrollTop > 0), "Legal page must genuinely scroll");
    }
    await page.goto(base + "/not-a-page"); await zoom();
    await assertReachable(page.getByRole("link", { name: "Go Back Home" }), { scroll: true }); actions++;
    await page.goto(base + "/");
    await page.getByRole("button", { name: "Open isolated test workspace", exact: true }).click();
    await page.locator(".setup-content").waitFor();
    const session = await (await context.request.get(base + "/api/session")).json();
    assert.equal(session.developmentTestAuth, true);
    assert.match(session.user.uid, /^test_/);
    for (let step = 0; step < 7; step++) {
      await page.waitForFunction(index => document.querySelector(".progress-row strong")?.textContent === `${index + 1} / 7`, step);
      await zoom();
      const action = page.locator("footer .next");
      // No scrolling into view here: actions must be visible immediately.
      await assertReachable(action); actions++;
      if (step === 0) {
        await page.getByRole("button", { name: /Mix of both/ }).click();
        await page.waitForFunction(() => document.activeElement === document.querySelector("footer .next"));
        assert.equal(await page.locator(".selection-feedback").textContent().then(text => text.trim()), "Mix of both selected.");
        assert.equal(await page.locator(".progress-row strong").textContent(), "1 / 7", "Selection must not auto-advance");
        await page.screenshot({ path: `/tmp/onboarding-${label}.png` });
      }
      if (step === 2) await page.locator(".option-grid button").first().click();
      if (step === 3) await page.getByRole("button", { name: /Chat \/ type/ }).click();
      if (step === 4) {
        await page.getByLabel("A short note (optional)").fill("Fictional short-window regression check.");
        // Model a keyboard that resizes only the Visual Viewport, not innerHeight.
        await page.evaluate(() => {
          Object.defineProperty(window.visualViewport, "height", { configurable: true, value: 280 });
          window.visualViewport.dispatchEvent(new Event("resize"));
        });
        await assertReachable(action); actions++;
        await page.evaluate(() => {
          delete window.visualViewport.height;
          window.visualViewport.dispatchEvent(new Event("resize"));
        });
      }
      if (step === 5) await page.getByRole("button", { name: /Step-by-step detail/ }).click();
      await assertReachable(action);
      assert.equal(await action.isEnabled(), true);
      await action.click(); steps++;
      if (step < 6) await page.waitForFunction(index => document.querySelector(".progress-row strong")?.textContent === `${index + 2} / 7`, step);
    }
    await page.locator(".sidebar").waitFor({ state: "attached" });
    async function navigate(label) {
      const menu = page.getByRole("button", { name: "Open menu", exact: true });
      if (await menu.isVisible() && !(await page.locator(".sidebar").getAttribute("class")).includes("open")) await menu.click();
      if (["Tasks", "Connections"].includes(label) && !await page.locator(".sidebar .submenu").count()) await page.locator(".sidebar .section-toggle").click();
      await page.locator(".sidebar .nav-item").filter({ hasText: new RegExp(label, "i") }).first().click();
      await zoom();
    }
    const fixture = await context.request.post(base + "/api/documents", { data: {
      collectionPath: "conversations", docId: "viewport-dialog",
      data: { title: "Fictional viewport dialog", createdAt: Date.now(), updatedAt: Date.now(), messageCount: 0 },
    } });
    assert.equal(fixture.ok(), true);
    await navigate("Chat");
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).first().click();
    await zoom();
    await assertReachable(page.getByRole("button", { name: "Delete conversation", exact: true }), { scroll: true }); actions++;
    await page.getByRole("button", { name: "Keep conversation", exact: true }).click();
    for (const [label, selector] of [["Memory", ".memory-page"], ["Connections", ".connections-page"], ["Tasks", ".tasks-page"], ["Action Ledger", ".content > div"], ["Settings", ".settings-page"]]) {
      await navigate(label);
      await page.locator(selector).first().waitFor();
      const scrollable = await page.locator(selector).first().evaluate(element => /auto|scroll/.test(getComputedStyle(element).overflowY) && element.clientHeight <= innerHeight);
      assert.equal(scrollable, true, `${label} needs a bounded scroll container at ${label}`);
      const button = page.locator(selector).first().getByRole("button").first();
      if (await button.count()) { await assertReachable(button, { scroll: true }); actions++; }
    }
    await page.getByRole("button", { name: /Privacy/ }).click(); await zoom();
    await page.getByRole("button", { name: "Delete my account", exact: true }).click();
    await zoom();
    const confirm = page.getByRole("button", { name: "Permanently delete account", exact: true });
    await assertReachable(confirm, { scroll: true }); actions++;
    await page.getByLabel(/Type DELETE MY ACCOUNT/).fill("DELETE MY ACCOUNT");
    await assertReachable(confirm, { scroll: true });
    assert.equal(await confirm.isEnabled(), true);
    await confirm.click();
    await page.getByRole("heading", { name: "Welcome Back" }).waitFor();
    assert.equal((await context.request.get(base + "/api/session")).status(), 401);
    assert.deepEqual(errors, []);
    console.info(`PASS ${label}: all seven onboarding actions visible/uncovered and advanced; auth/legal/panel/account actions reachable; keyboard-overlay simulation; fictional account removed.`);
    await context.close();
  }
} finally { await browser.close(); }
console.info(`PASS viewport regression: ${viewportScenarios.length} scenarios, ${steps} onboarding advances, ${actions} action reachability checks.`);
