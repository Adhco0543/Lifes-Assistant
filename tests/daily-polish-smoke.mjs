import assert from "node:assert/strict";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const base = new URL(process.env.APP_TEST_URL || "http://127.0.0.1:80").origin;
assert.ok(!process.env.REPLIT_DEPLOYMENT && process.env.NODE_ENV !== "production");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname) || new URL(base).hostname.endsWith(".replit.dev"));
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await chromium.launch({ executablePath: globSync("/nix/store/*playwright-browsers*/chromium-*/chrome-linux/chrome")[0], args: ["--no-sandbox"] });
const report = [];
async function keyboardActivate(page, locator) {
  // Entering keyboard modality matters when focus was restored after a pointer action.
  await page.keyboard.press("Tab");
  for (let index = 0; index < 150; index++) {
    if (await locator.evaluate(element => element === document.activeElement)) {
      assert.ok(await locator.evaluate(element => getComputedStyle(element).outlineStyle !== "none"), "Keyboard focus must be visible");
      await page.keyboard.press("Enter"); return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error("Control was not reachable with Tab: " + await locator.textContent());
}
async function openMenu(page, mobile) {
  if (mobile && !(await page.locator(".sidebar").getAttribute("class")).includes("open")) {
    const exit = page.getByRole("button", { name: "Exit chat and return to dashboard" });
    if (!await page.getByRole("button", { name: "Open menu", exact: true }).isVisible() && await exit.isVisible()) await keyboardActivate(page, exit);
    await keyboardActivate(page, page.getByRole("button", { name: "Open menu", exact: true }));
  }
}
try {
  for (const mobile of [false, true]) {
    const context = await browser.newContext({ viewport: mobile ? { width: 360, height: 800 } : { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"], ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    // This UI/accessibility suite deliberately tests an honest AI-outage state.
    // The separate signed-in migration smoke makes the real AI calls.
    await page.route("**/api/chat", route => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Fictional UI-test AI outage. No AI request was made." }) }));
    await page.goto(base + "/");
    await page.getByRole("button", { name: "Open isolated test workspace", exact: true }).click({ timeout: 45000 });
    await page.getByRole("button", { name: /Mix of both/ }).click({ timeout: 45000 });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    for (let step = 0; step < 8; step++) {
      const save = page.getByRole("button", { name: "Save and open Life’s Assistant", exact: true });
      if (await save.count()) { await save.click(); break; }
      const skip = page.getByRole("button", { name: "Skip question", exact: true });
      if (await skip.isEnabled()) await skip.click(); else await page.getByRole("button", { name: "Continue", exact: true }).click();
    }
    await page.locator(".sidebar").waitFor({ state: "attached" }); await openMenu(page, mobile);
    await page.getByRole("button", { name: /New conversation/ }).waitFor();
    const session = await (await context.request.get(base + "/api/session")).json();
    assert.match(session.user.uid, /^test_/);
    async function api(path, method = "GET", data) {
      const response = await context.request.fetch(base + "/api" + path, { method, ...(data ? { data } : {}) });
      assert.ok(response.ok(), `Fixture API ${path}: ${response.status()}`);
      return response.json();
    }
    await api("/documents", "POST", { collectionPath: "conversations", docId: "polish-fixture", data: { title: "Fictional polish fixture", createdAt: Date.now(), updatedAt: Date.now(), messageCount: 0 } });
    for (const [id, role, content, timestamp] of [
      ["question", "user", "Fictional interface fixture, not a real AI result.", Date.now() - 1000],
      ["answer", "assistant", "Fictional saved UI fixture.\n\n| Item | Price |\n| --- | --- |\n| Garden seeds | £4 |\n\n```js\nconst fictional = 'a deliberately long code line for horizontal scrolling';\n```\n\n" + "Fictional paragraph for scroll testing.\n\n".repeat(30), Date.now()],
    ]) await api("/workspace/save-message", "POST", { id, role, content, timestamp, conversationId: "polish-fixture" });
    await api("/documents", "POST", { collectionPath: "records", docId: "polish-task", data: { kind: "task", title: "Fictional accessibility task", status: "open", createdAt: Date.now(), updatedAt: Date.now() } });
    await page.reload(); await page.locator(".sidebar").waitFor({ state: "attached" }); await openMenu(page, mobile);
    const labels = ["Home", "Chat", "Life Radar", "Focus", "Memory", "Search", "Tasks", "Lists", "Reminders", "Trackers", "Projects", "People", "Quotes", "Notes", "Email", "Materials", "Connections", "Action Ledger", "Settings"];
    for (const label of labels) {
      await openMenu(page, mobile);
      const workspaceToggle = page.locator(".sidebar .section-toggle");
      if (["Tasks", "Projects", "People", "Quotes", "Notes", "Email", "Materials", "Connections"].includes(label) && !await page.locator(".sidebar .submenu").count()) await keyboardActivate(page, workspaceToggle);
      const target = page.locator(".sidebar .nav-item").filter({ hasText: new RegExp(label, "i") }).first();
      assert.equal(await target.count(), 1, `${label} must be reachable from navigation`);
      const targetLabel = (await target.textContent()).trim();
      await keyboardActivate(page, target);
      await page.waitForTimeout(600);
      if (label === "Chat") await page.screenshot({ path: `/tmp/stage2b-signed-${mobile ? "phone" : "desktop"}.png` });
      await page.evaluate(axe);
      const result = await page.evaluate(async () => window.axe.run(document, { iframes: false, runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } }));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      const entry = { device: mobile ? "phone360" : "desktop", screen: targetLabel, overflow, violations: result.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })) };
      report.push(entry);
      writeFileSync("/tmp/stage2b-accessibility.json", JSON.stringify(report, null, 2));
      console.info(`${entry.device} ${targetLabel}: ${entry.violations.length} accessibility violations; horizontal overflow=${overflow}`);
      if (label === "Settings") {
        for (let category = 1; category < 6; category++) {
          const control = page.locator(".category-list button").nth(category);
          await keyboardActivate(page, control);
          await page.waitForTimeout(300); await page.evaluate(axe);
          const panel = await page.evaluate(async () => window.axe.run(document, { iframes: false, runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } }));
          report.push({ device: entry.device, screen: "Settings " + (await control.locator("strong").textContent()), overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), violations: panel.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })) });
        }
        await keyboardActivate(page, page.locator(".category-list button").first());
        await keyboardActivate(page, page.getByRole("button", { name: "Open system status" }));
        await page.waitForTimeout(500); await page.evaluate(axe);
        const system = await page.evaluate(async () => window.axe.run(document, { iframes: false, runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } }));
        report.push({ device: entry.device, screen: "System status", overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), violations: system.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })) });
      }
    }
    // Exercise actual conversation CRUD, export and confirmed removal with only this fictional owner.
    await openMenu(page, mobile);
    await keyboardActivate(page, page.locator(".sidebar .nav-item").filter({ hasText: /Chat/i }).first());
    await page.getByRole("button", { name: "Copy code", exact: true }).click();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /const fictional/);
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page.getByRole("searchbox", { name: "Search titles and saved messages" }).fill("Fictional polish fixture");
    await page.getByRole("button", { name: "Rename", exact: true }).waitFor();
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await page.getByLabel("Conversation title", { exact: true }).fill("Renamed fictional fixture");
    await page.getByRole("button", { name: "Save title", exact: true }).click();
    await page.getByRole("searchbox").fill("Renamed fictional");
    await page.getByRole("button", { name: "Pin", exact: true }).click();
    await page.getByRole("button", { name: "Unpin", exact: true }).waitFor();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("button", { name: "Keep conversation", exact: true }).click();
    assert.equal((await api("/documents?collectionPath=conversations%2Fpolish-fixture%2Fmessages")).documents.length, 2);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const deletion = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/conversations/polish-fixture") && response.request().method() === "DELETE");
    await page.getByRole("button", { name: "Delete conversation", exact: true }).click();
    assert.equal((await deletion).status(), 200);
    assert.equal((await api("/documents?collectionPath=conversations%2Fpolish-fixture%2Fmessages")).documents.length, 0);
    const messageInput = page.locator("#message-input");
    await messageInput.fill("Fictional unsent draft.");
    await context.setOffline(true);
    await page.getByRole("status").filter({ hasText: /offline/ }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Send message", exact: true }).isEnabled(), false);
    if (mobile) { await messageInput.press("End"); await messageInput.press("Enter"); assert.equal(await messageInput.inputValue(), "Fictional unsent draft.\n"); }
    await context.setOffline(false);
    await page.reload();
    await page.locator(".sidebar").waitFor({ state: "attached" }); await openMenu(page, mobile);
    await keyboardActivate(page, page.locator(".sidebar .nav-item").filter({ hasText: /Chat/i }).first());
    await page.locator("#message-input").waitFor();
    assert.match(await page.locator("#message-input").inputValue(), /Fictional unsent draft/);
    await openMenu(page, mobile);
    await keyboardActivate(page, page.locator(".sidebar .nav-item").filter({ hasText: /Settings/ }).first());
    await page.getByRole("button", { name: /Privacy/ }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download my data", exact: true }).click();
    const download = await downloadPromise;
    const data = JSON.parse(readFileSync(await download.path(), "utf8"));
    assert.equal(data.accountId, session.user.uid);
    assert.ok(data.documents.every(row => row.user_id === session.user.uid));
    await page.getByRole("button", { name: "Delete my account", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "Permanently delete account" }).isEnabled(), false);
    await page.getByLabel(/Type DELETE MY ACCOUNT/).fill("DELETE MY ACCOUNT");
    await page.getByRole("button", { name: "Permanently delete account", exact: true }).click();
    await page.getByRole("heading", { name: "Welcome Back" }).waitFor({ timeout: 45000 });
    assert.equal((await context.request.get(base + "/api/documents?collectionPath=records")).status(), 401);
    assert.deepEqual(errors, []);
    console.info(`PASS ${mobile ? "phone360" : "desktop"}: keyboard navigation, conversation search/rename/pin/confirmed cascade, account JSON export and confirmed fictional account deletion.`);
    await context.close();
  }
} finally {
  writeFileSync("/tmp/stage2b-accessibility.json", JSON.stringify(report, null, 2));
  await browser.close();
}
assert.equal(report.filter(entry => entry.overflow || entry.violations.length).length, 0, "Review /tmp/stage2b-accessibility.json");
