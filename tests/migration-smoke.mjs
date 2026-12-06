import assert from "node:assert/strict";
import { paceAiSmoke } from "./ai-smoke-pacing.mjs";
import { globSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { assertReachable, doubleText } from "./viewport-scenarios.mjs";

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
async function completedReply(response) {
  if (!response.headers()["content-type"]?.includes("text/event-stream")) return response.json();
  // Chromium does not retain EventStream bodies for Network.getResponseBody.
  // Observe a cloned browser Response, without replacing any API result.
  const page = response.frame().page(), requestId = response.request().postDataJSON().requestId;
  await page.waitForFunction(id => window.__assistantTestStreams?.some(stream => stream.requestId === id && stream.finished), requestId, { timeout: 120000 });
  const observed = await page.evaluate(id => window.__assistantTestStreams.find(stream => stream.requestId === id), requestId);
  assert.equal(observed.error, undefined);
  const events = observed.events;
  const failure = events.find(event => event.type === "error");
  assert.equal(failure, undefined, "The assistant stream must complete without a terminal error.");
  const done = events.find(event => event.type === "done");
  assert.ok(done, "A final stream result must be received.");
  return done.data;
}
const phone = process.env.APP_TEST_PHONE === "true";
const normalViewport = { width: Number(process.env.APP_TEST_WIDTH || (phone ? 360 : 1280)), height: Number(process.env.APP_TEST_HEIGHT || (phone ? 800 : 900)) };
async function openSidebar(page) {
  await page.locator(".sidebar").waitFor({ state: "attached" });
  const toggle = page.getByRole("button", { name: "Open menu", exact: true });
  if (await toggle.isVisible() && !(await page.locator(".sidebar").getAttribute("class")).includes("open")) await toggle.click();
}
async function send(page, input) {
  await paceAiSmoke();
  await page.waitForFunction(() => {
    const button = document.querySelector('button[aria-label="Send message"]');
    return button && !button.disabled;
  });
  if (phone) await page.getByRole("button", { name: "Send message", exact: true }).click();
  else await input.press("Enter");
}
try {
  const context = await browser.newContext({ viewport: normalViewport, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const originalFetch = window.fetch;
    window.__assistantTestStreams = [];
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      if (response.headers.get("content-type")?.includes("text/event-stream")) {
        const request = JSON.parse(args[1]?.body || "{}");
        const observed = { requestId: request.requestId, events: [], finished: false };
        window.__assistantTestStreams.push(observed);
        void response.clone().text().then(text => {
          observed.events = text.split("\n\n").filter(frame => frame.startsWith("data: ")).map(frame => JSON.parse(frame.slice(6)));
        }).catch(error => { observed.error = String(error); }).finally(() => { observed.finished = true; });
      }
      return response;
    };
  });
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
  await page.getByText("404", { exact: true }).waitFor();
  await page.goto(`${baseURL}/`);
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
  await page.setViewportSize(normalViewport);
  if (process.env.APP_TEST_TEXT_ZOOM === "true") await doubleText(page);
  await page.goto(`${baseURL}/dashboard`);
  await page.getByRole("button", { name: /Mix of both/ }).click({ timeout: 45000 });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  for (let step = 0; step < 8; step++) {
    const save = page.getByRole("button", { name: "Save and open Life’s Assistant", exact: true });
    if (process.env.APP_TEST_TEXT_ZOOM === "true") await doubleText(page);
    await assertReachable(page.locator("footer .next"));
    if (await save.count()) { await save.click(); break; }
    const skip = page.getByRole("button", { name: "Skip question", exact: true });
    if (await skip.isEnabled()) await skip.click();
    else await page.getByRole("button", { name: "Continue", exact: true }).click();
  }
  await openSidebar(page);
  await page.getByRole("button", { name: "New conversation", exact: false }).waitFor({ timeout: 45000 });
  console.info("PASS: fresh fictional account completed onboarding and saved mixed mode.");
  await page.getByRole("button", { name: "New conversation", exact: false }).click();
  const input = page.locator("#message-input");
  await input.waitFor();
  await input.fill("Reply in one short sentence containing the words release check.");
  const firstReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.message === "Reply in one short sentence containing the words release check.", { timeout: 120000 });
  await send(page, input);
  const reply = await firstReply;
  assert.equal(reply.status(), 200);
  assert.match(reply.headers()["content-type"], /text\/event-stream/);
  const replyBody = await completedReply(reply);
  assert.ok(replyBody.provider.startsWith("replit-ai"));
  assert.match(replyBody.message, /release check/i);
  await page.waitForFunction(() => !document.querySelector("#message-input")?.disabled);
  const title = `Release smoke task ${Date.now()}`;
  await input.fill(`Create exactly one task named "${title}", normal priority, with no project and no due date. Use your create_task tool now, then confirm it was saved.`);
  const taskReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.message?.includes(title), { timeout: 120000 });
  await send(page, input);
  const taskResponse = await taskReply;
  assert.equal(taskResponse.status(), 200);
  const taskBody = await completedReply(taskResponse);
  assert.ok(taskBody.actions?.some(action => action.status === "done"), "A real tool action must be completed.");
  await page.waitForFunction(() => !document.querySelector("#message-input")?.disabled);
  console.info(`PASS: signed-in real AI reply and completed task tool call (${taskBody.model}).`);
  const taskIds = async () => {
    const response = await page.context().request.get(`${baseURL}/api/documents?collectionPath=records&limit=200`);
    assert.equal(response.status(), 200);
    return (await response.json()).documents.filter(document => document.data.kind === "task").map(document => document.id).sort();
  };
  const beforeRevision = await taskIds();
  assert.equal(beforeRevision.length, 1);
  const regenerated = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.revisionOf?.kind === "regenerate", { timeout: 120000 });
  await paceAiSmoke();
  await page.getByRole("button", { name: "Regenerate", exact: true }).last().click();
  const regeneration = await completedReply(await regenerated);
  assert.equal(regeneration.actions?.length || 0, 0);
  assert.deepEqual(await taskIds(), beforeRevision);
  await page.waitForFunction(() => !document.querySelector("#message-input")?.disabled);
  await page.getByRole("button", { name: "Edit and resend", exact: true }).click();
  await input.fill("Summarize the saved fictional task in one sentence. Do not change it.");
  const edited = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.revisionOf?.kind === "edit", { timeout: 120000 });
  await send(page, input);
  const editReply = await completedReply(await edited);
  assert.equal(editReply.actions?.length || 0, 0);
  assert.deepEqual(await taskIds(), beforeRevision);
  await page.waitForFunction(() => !document.querySelector("#message-input")?.disabled);
  console.info("PASS: real Regenerate and Edit/resend replies; the task IDs stayed unchanged and neither revision repeated a tool action.");
  const webPrompt = "Search the web for the official PostgreSQL full-text search documentation. Reply in one short sentence with a source citation.";
  await input.fill(webPrompt);
  const webReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.message === webPrompt, { timeout: 120000 });
  await send(page, input);
  const webData = await completedReply(await webReply);
  assert.ok(webData.sources?.length > 0, "Real provider citations must reach the browser.");
  await page.getByRole("navigation", { name: "Reply sources" }).last().getByRole("link").first().waitFor();
  await page.screenshot({ path: "generated-artifacts/stage2-sources-desktop.png" });
  console.info(`PASS: real web search returned ${webData.sources.length} provider source links in the chat UI.`);
  const stopPrompt = "Write a long numbered list of 100 fictional garden planning suggestions, with a full sentence for every item. This is a streaming cancellation test; do not use tools.";
  const previousReplies = await page.locator(".message-assistant .message-bubble:not(.typing)").count();
  await input.fill(stopPrompt);
  const stoppedReply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().postDataJSON()?.message === stopPrompt, { timeout: 120000 });
  await send(page, input);
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  const streamingResponse = await stoppedReply;
  await page.waitForFunction(previous => document.querySelectorAll(".message-assistant .message-bubble:not(.typing)").length > previous, previousReplies);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.screenshot({ path: "generated-artifacts/stage2-streaming-desktop.png" });
  const stopped = await completedReply(streamingResponse);
  assert.equal(stopped.cancelled, true);
  assert.ok(stopped.message.length > 0);
  await page.getByRole("button", { name: "Continue", exact: true }).last().waitFor();
  console.info("PASS: live streamed text, Stop preserved partial output, and Continue is available.");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Continue", exact: true }).last().scrollIntoViewIfNeeded();
  const sendBounds = await page.locator(".send-btn").boundingBox();
  assert.ok(sendBounds && sendBounds.x >= 0 && sendBounds.x + sendBounds.width <= 390, "The mobile Send button must fit inside the viewport.");
  await page.screenshot({ path: "generated-artifacts/stage2-stopped-mobile.png" });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.setViewportSize(normalViewport);
  await openSidebar(page);
  await page.locator(".sidebar").getByRole("button", { name: /Tasks/ }).click();
  await page.locator(".task-title").filter({ hasText: title }).waitFor();
  await page.screenshot({ path: "generated-artifacts/signed-in-tasks-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.screenshot({ path: "generated-artifacts/signed-in-tasks-mobile.png" });
  await page.setViewportSize(normalViewport);
  await openSidebar(page);
  await page.locator(".sidebar").getByRole("button", { name: /Action ledger/i }).click();
  await page.getByText(title, { exact: false }).first().waitFor();
  await page.screenshot({ path: "generated-artifacts/signed-in-ledger-desktop.png" });
  await page.reload();
  await openSidebar(page);
  await page.locator(".sidebar").getByRole("button", { name: /^.*Chat$/ }).click({ timeout: 45000 });
  await page.getByText(title, { exact: false }).first().waitFor();
  console.info("PASS: task visible in Tasks and Action Ledger; conversation survived reload.");
  await openSidebar(page);
  await page.locator(".sidebar").getByRole("button", { name: /Memory/ }).click();
  const searchToggle = page.getByRole("checkbox", { name: /Allow live web search/ });
  await searchToggle.waitFor();
  const searchSaved = page.waitForResponse(response => new URL(response.url()).pathname === "/api/assistant/settings" && response.request().method() === "PATCH");
  await searchToggle.uncheck();
  assert.equal((await searchSaved).status(), 200);
  assert.equal((await (await page.context().request.get(`${baseURL}/api/assistant/settings`)).json()).webSearchEnabled, false);
  await searchToggle.check();
  await page.getByRole("textbox", { name: "Memory to save" }).fill("Fictional stage two memory.");
  await page.getByRole("button", { name: "Remember this", exact: true }).click();
  await page.getByText("Fictional stage two memory.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Memory to save" }).fill("Edited fictional stage two memory.");
  await page.getByRole("button", { name: "Save memory changes", exact: true }).click();
  await page.getByText("Edited fictional stage two memory.", { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "generated-artifacts/stage2-memory-mobile.png" });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.getByRole("button", { name: "Forget", exact: true }).click();
  await page.getByRole("button", { name: "Confirm forget", exact: true }).click();
  await page.getByText("No persistent memories yet.", { exact: true }).waitFor();
  await page.setViewportSize(normalViewport);
  console.info("PASS: real PostgreSQL-backed memory add/edit/forget and per-user search toggle.");
  const secondTab = await page.context().newPage();
  await secondTab.goto(`${baseURL}/dashboard`);
  await openSidebar(secondTab);
  await secondTab.getByRole("button", { name: /New conversation/ }).waitFor({ timeout: 45000 });
  await openSidebar(page);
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
