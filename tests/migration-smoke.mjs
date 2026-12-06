import assert from "node:assert/strict";
import { globSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const baseURL = new URL(process.env.APP_TEST_URL || "http://127.0.0.1:80").origin;
const hostname = new URL(baseURL).hostname;
assert.ok(!process.env.REPLIT_DEPLOYMENT && process.env.NODE_ENV !== "production", "Do not run this smoke in a published/production process.");
assert.ok(["127.0.0.1", "localhost"].includes(hostname) || hostname.endsWith(".replit.dev"), "Only workspace preview URLs are allowed.");
for (const [method, path] of [
  ["POST", "/chat"], ["POST", "/life-radar"], ["POST", "/email/send"],
  ["POST", "/transcribe"], ["GET", "/system-status"], ["GET", "/cron/life-radar"],
  ...["google", "github"].flatMap(provider =>
    ["start", "test", "revoke", ...(provider === "google" ? ["firebase"] : ["repos"])]
      .map(action => ["POST", `/integrations/${provider}/${action}`])),
]) {
  const response = await fetch(`${baseURL}/api${path}`, {
    method, ...(method === "POST" ? {
      headers: { "content-type": "application/json" }, body: "{}",
    } : {}),
  });
  assert.equal(response.status, 401, `${method} ${path} must require authentication`);
}
const health = await fetch(`${baseURL}/api/healthz`);
assert.equal(health.status, 200);
assert.equal((await fetch(`${baseURL}/api/integrations/status`)).status, 401);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  globSync("/nix/store/*playwright-browsers*/chromium-*/chrome-linux/chrome")[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  const demoApiCalls = [];
  page.on("pageerror", error => errors.push(error.message));
  const trackDemo = request => { if (new URL(request.url()).pathname.startsWith("/api/")) demoApiCalls.push(request.url()); };
  page.on("request", trackDemo);
  await page.goto(`${baseURL}/demo`);
  await page.getByRole("heading", { name: "Your life, with fewer loose ends." }).waitFor();
  await page.getByRole("button", { name: /Handle it/ }).first().click();
  await page.getByRole("button", { name: "Draft reply", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Edit reply draft" }).fill("Migration test draft");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Mark done", exact: true }).click();
  await page.locator(".handled").first().waitFor();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  assert.equal(await page.locator(".handled").count(), 0);
  await page.getByRole("button", { name: "Business", exact: true }).click();
  await page.getByRole("button", { name: "Everyday", exact: true }).click();
  mkdirSync("generated-artifacts", { recursive: true });
  await page.screenshot({ path: "generated-artifacts/demo-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "generated-artifacts/demo-mobile.png" });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  assert.deepEqual(demoApiCalls, [], "The fictional public demo must not initialize a live workspace.");
  page.off("request", trackDemo);
  await page.goto(`${baseURL}/not-a-real-page`);
  await page.getByText("404", { exact: true }).waitFor();
  await page.goto(`${baseURL}/test`);
  await page.waitForURL(`${baseURL}/`);
  await page.getByRole("heading", { name: "Welcome Back" }).waitFor();
  console.info("PASS: unsigned demo interactions, zero demo API calls, desktop/mobile layout, 404, and unsigned home.");

  await page.getByRole("button", { name: "Open isolated test workspace", exact: true }).click();
  await page.waitForURL(`${baseURL}/dashboard`);
  const signedSession = await (await page.context().request.get(`${baseURL}/api/session`)).json();
  assert.equal(signedSession.developmentTestAuth, true);
  assert.ok(signedSession.user.uid.startsWith("test_preview_"));
  const configurationResponse = await page.context().request.get(`${baseURL}/api/integrations/status`);
  assert.equal(configurationResponse.status(), 200);
  const configuration = await configurationResponse.json();
  assert.equal(configuration.github.callbackUrl, `${baseURL}/api/integrations/github/callback`);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${baseURL}/dashboard`);
  await page.getByRole("button", { name: /Mix of both/ }).click({ timeout: 45000 });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  for (let step = 0; step < 8; step++) {
    const save = page.getByRole("button", { name: "Save and open Life’s Assistant", exact: true });
    if (await save.count()) { await save.click(); break; }
    const skip = page.getByRole("button", { name: "Skip question", exact: true });
    if (await skip.isEnabled()) await skip.click();
    else await page.getByRole("button", { name: "Continue", exact: true }).click();
  }
  await page.getByRole("button", { name: "New conversation", exact: false }).waitFor({ timeout: 45000 });
  console.info("PASS: fresh fictional account completed onboarding and saved mixed mode.");
  await page.getByRole("button", { name: "New conversation", exact: false }).click();
  const input = page.locator("#message-input");
  await input.waitFor();
  await input.fill("Reply in one short sentence containing the words release check.");
  const firstReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.message === "Reply in one short sentence containing the words release check.", { timeout: 120000 });
  await input.press("Enter");
  const reply = await firstReply;
  assert.equal(reply.status(), 200);
  const replyBody = await reply.json();
  assert.ok(replyBody.provider.startsWith("replit-ai"));
  assert.match(replyBody.message, /release check/i);
  await page.waitForFunction(() => !document.querySelector("#message-input")?.disabled);
  const title = `Release smoke task ${Date.now()}`;
  await input.fill(`Create exactly one task named "${title}", normal priority, with no project and no due date. Use your create_task tool now, then confirm it was saved.`);
  const taskReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.message?.includes(title), { timeout: 120000 });
  await input.press("Enter");
  const taskResponse = await taskReply;
  assert.equal(taskResponse.status(), 200);
  const taskBody = await taskResponse.json();
  assert.ok(taskBody.actions?.some(action => action.status === "done"), "A real tool action must be completed.");
  await page.waitForFunction(() => !document.querySelector("#message-input")?.disabled);
  console.info(`PASS: signed-in real AI reply and completed task tool call (${taskBody.model}).`);
  await page.locator(".sidebar").getByRole("button", { name: /Tasks/ }).click();
  await page.locator(".task-title").filter({ hasText: title }).waitFor();
  await page.screenshot({ path: "generated-artifacts/signed-in-tasks-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.screenshot({ path: "generated-artifacts/signed-in-tasks-mobile.png" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator(".sidebar").getByRole("button", { name: /Action ledger/i }).click();
  await page.getByText(title, { exact: false }).first().waitFor();
  await page.screenshot({ path: "generated-artifacts/signed-in-ledger-desktop.png" });
  await page.reload();
  await page.locator(".sidebar").getByRole("button", { name: /^.*Chat$/ }).click({ timeout: 45000 });
  await page.getByText(title, { exact: false }).first().waitFor();
  console.info("PASS: task visible in Tasks and Action Ledger; conversation survived reload.");
  const secondTab = await page.context().newPage();
  await secondTab.goto(`${baseURL}/dashboard`);
  await secondTab.getByRole("button", { name: /New conversation/ }).waitFor({ timeout: 45000 });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("heading", { name: "Welcome Back" }).waitFor();
  await secondTab.getByRole("heading", { name: "Welcome Back" }).waitFor({ timeout: 10000 });
  assert.equal((await page.context().request.get(`${baseURL}/api/documents?collectionPath=records`)).status(), 401);
  console.info("PASS: sign-out removed authenticated access and cleared the second tab.");
  assert.deepEqual(errors, []);
  console.info("Passed: API authentication, callback origins, demo drafts and undo, modes, mobile layout, 404, and home redirect.");
} finally {
  await browser.close();
}
