import assert from "node:assert/strict";
import { globSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const baseURL = new URL(process.env.APP_TEST_URL || "http://127.0.0.1:80").origin;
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
const configuration = await (await fetch(`${baseURL}/api/integrations/status`)).json();
assert.equal(configuration.github.callbackUrl, `${baseURL}/api/integrations/github/callback`);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  globSync("/nix/store/*playwright-browsers*/chromium-*/chrome-linux/chrome")[0];
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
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
  await page.goto(`${baseURL}/not-a-real-page`);
  await page.getByText("404", { exact: true }).waitFor();
  await page.goto(`${baseURL}/test`);
  await page.waitForURL(`${baseURL}/`);
  await page.getByRole("heading", { name: "Welcome Back" }).waitFor();
  assert.deepEqual(errors, []);
  console.info("Passed: API authentication, callback origins, demo drafts and undo, modes, mobile layout, 404, and home redirect.");
} finally {
  await browser.close();
}
