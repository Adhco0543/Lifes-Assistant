import { afterEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch, setSessionRefresher } from "../artifacts/lifes-assistant/src/lib/authenticatedFetch";
import { readChatResponse } from "../artifacts/lifes-assistant/src/lib/chatStream";

afterEach(() => { vi.restoreAllMocks(); setSessionRefresher(); localStorage.clear(); });
function streamResponse(events: unknown[]) {
  const bytes = new TextEncoder().encode(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""));
  return new Response(new ReadableStream({
    start(controller) {
      // Split at arbitrary byte boundaries to exercise incremental parsing.
      for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream" } });
}
describe("streaming reply parser", () => {
  it("renders UTF-8 deltas and statuses before consuming the final reply", async () => {
    const delta = vi.fn(), status = vi.fn();
    const result = await readChatResponse(streamResponse([
      { type: "status", message: "Adding a task…" }, { type: "delta", text: "Café ☕" },
      { type: "done", data: { type: "chat", message: "Café ☕", incomplete: true,
        sources: [{ title: "Fixture", url: "https://example.org/" }] } },
    ]), { delta, status });
    expect(delta).toHaveBeenCalledWith("Café ☕");
    expect(status).toHaveBeenCalledWith("Adding a task…");
    expect(result.incomplete).toBe(true); expect(result.sources).toHaveLength(1);
  });
  it("retains delivered partial text when the stream drops", async () => {
    const delta = vi.fn();
    await expect(readChatResponse(streamResponse([{ type: "delta", text: "Partial text" }]), { delta, status: vi.fn() })).rejects.toThrow(/same message safely/);
    expect(delta).toHaveBeenCalledWith("Partial text");
  });
  it("accepts the existing non-streaming JSON fallback", async () => {
    const result = await readChatResponse(Response.json({ type: "chat", message: "Buffered answer" }), { delta: vi.fn(), status: vi.fn() });
    expect(result.message).toBe("Buffered answer");
  });
  it("surfaces safe midstream errors instead of treating partial text as complete", async () => {
    await expect(readChatResponse(streamResponse([
      { type: "delta", text: "Partial" }, { type: "error", status: 503, data: { error: "Temporarily unavailable. Retry safely." } },
    ]), { delta: vi.fn(), status: vi.fn() })).rejects.toThrow(/Temporarily unavailable/);
  });
});
describe("silent cookie-session refresh", () => {
  it("refreshes once on 401, without adding a bearer token", async () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    setSessionRefresher(refresh, "fixture-user");
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({}, { status: 401 })).mockResolvedValueOnce(Response.json({ ok: true }));
    expect((await authenticatedFetch("/api/fixture")).status).toBe(200);
    expect(refresh).toHaveBeenCalledTimes(1); expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1]?.headers).toBeUndefined();
  });
  it("does not refresh or sign out on provider/database 503", async () => {
    const refresh = vi.fn(); setSessionRefresher(refresh, "fixture-user");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}, { status: 503 }));
    expect((await authenticatedFetch("/api/fixture")).status).toBe(503);
    expect(refresh).not.toHaveBeenCalled();
  });
  it("never replays an account A mutation under account B after refresh", async () => {
    setSessionRefresher(async () => { setSessionRefresher(async () => {}, "account-b"); }, "account-a");
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}, { status: 401 }));
    expect((await authenticatedFetch("/api/fixture", { method: "POST", body: "account-a-private-input" })).status).toBe(401);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
