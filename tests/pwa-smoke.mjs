import assert from "node:assert/strict";
import { createServer } from "node:http";
import { globSync, readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { chromium } from "playwright-core";
import { securityHeaders } from "../config/security-headers.mjs";

// A bounded, local production-asset fixture. No API, sign-in or remote transport.
assert.ok(!process.env.REPLIT_DEPLOYMENT);
const root = resolve("artifacts/lifes-assistant/dist/public");
assert.ok(existsSync(root + "/service-worker.js"), "Build the frontend first.");
let apiRequests = 0;
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path.startsWith("/api/")) { apiRequests++; res.writeHead(503); res.end(); return; }
  let file = resolve(root, "." + decodeURIComponent(path));
  if (!file.startsWith(root + sep) && file !== root) { res.writeHead(403); res.end(); return; }
  if (!existsSync(file) || !statSync(file).isFile()) file = root + "/index.html";
  const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };
  res.writeHead(200, { ...securityHeaders(false), "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
  res.end(readFileSync(file));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: globSync("/nix/store/*playwright-browsers*/chromium-*/chrome-linux/chrome")[0], args: ["--no-sandbox"] });
try {
  const context = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
  await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const response = await page.goto(base + "/privacy");
  await page.getByRole("heading", { name: /Privacy/ }).waitFor();
  const headers = response.headers();
  assert.match(headers["content-security-policy"], /frame-ancestors 'self'/);
  assert.ok(!headers["content-security-policy"].includes("'unsafe-eval'"));
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.match(headers["strict-transport-security"], /max-age=31536000/);
  assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin");
  const manifestPath = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await context.request.get(new URL(manifestPath, base).href)).json();
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.icons.some(icon => icon.sizes === "192x192"));
  assert.ok(manifest.icons.some(icon => icon.sizes === "512x512"));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.goto(base + "/dashboard");
  await page.getByRole("heading", { name: /offline/i }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(request => request.url)))).flat());
  assert.ok(cached.length > 0);
  assert.ok(cached.every(url => !/\/api\/|__clerk|conversations|records|account/.test(new URL(url).pathname)));
  assert.equal(apiRequests, 0);
  assert.deepEqual(errors, []);
  console.info("PASS: production security headers, manifest icons, real service-worker control, offline shell at 360px, no API/private-data cache or requests.");
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
