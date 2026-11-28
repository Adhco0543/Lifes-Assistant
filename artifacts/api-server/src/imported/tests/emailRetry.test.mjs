import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/email/send/route.ts";

test("approved email retries use one owner-scoped provider idempotency key", async () => {
  const previous = Object.fromEntries(["NEXT_PUBLIC_FIREBASE_API_KEY", "RESEND_API_KEY", "EMAIL_FROM", "EMAIL_DOMAIN_VERIFIED"].map(key => [key, process.env[key]]));
  const originalFetch = global.fetch;
  Object.assign(process.env, {
    NEXT_PUBLIC_FIREBASE_API_KEY: "fictional-test-key",
    RESEND_API_KEY: "fictional-test-key",
    EMAIL_FROM: "demo@example.invalid",
    EMAIL_DOMAIN_VERIFIED: "true",
  });
  const keys = [];
  global.fetch = async (url, init) => {
    if (String(url).startsWith("https://identitytoolkit.googleapis.com/")) {
      const token = JSON.parse(init.body).idToken;
      return Response.json({ users: [{ localId: token === "owner-b-token" ? "fictional-owner-b" : "fictional-owner-a" }] });
    }
    assert.equal(String(url), "https://api.resend.com/emails", "No unexpected external service is allowed in this test");
    keys.push(init.headers["Idempotency-Key"]);
    return Response.json({ id: "fictional-provider-receipt" });
  };
  const request = (token = "owner-a-token", body = { to: "recipient@example.invalid", subject: "Fictional review", text: "A safe fictional email.", uid: "attacker-cannot-pick-owner" }) =>
    new Request("https://example.invalid/api/email/send", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    assert.equal((await POST(request())).status, 200);
    assert.equal((await POST(request())).status, 200);
    assert.equal((await POST(request("owner-b-token"))).status, 200);
    assert.match(keys[0], /^[a-f0-9]{64}$/);
    assert.equal(keys[0], keys[1], "Retry after a timeout or reload must reuse the provider key");
    assert.notEqual(keys[0], keys[2], "Different Firebase owners must never share a send key");
    assert.equal((await POST(request("owner-a-token", { to: {}, subject: "No", text: "No" }))).status, 400);
    assert.equal((await POST(request("owner-a-token", null))).status, 400);
    assert.equal(keys.length, 3, "Malformed input must never reach the provider");
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
