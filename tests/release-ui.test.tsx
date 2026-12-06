import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Home from "../artifacts/lifes-assistant/src/components/LifeAssistantHome";
import Radar from "../artifacts/lifes-assistant/src/components/RadarCenter";
import Memory from "../artifacts/lifes-assistant/src/components/MemoryCenter";
import Brief from "../artifacts/lifes-assistant/src/components/FocusBrief";
import TranscriptViewer from "../artifacts/lifes-assistant/src/components/TranscriptViewer";
import { buildWorkspaceBrief } from "../artifacts/lifes-assistant/src/lib/focusBrief";
import { prepareRadarHandoff } from "../artifacts/lifes-assistant/src/lib/radarHandoff";
import { modeConfig } from "../artifacts/lifes-assistant/src/lib/modeConfig";
import { getVisibleTools, normalizeLifePreferences } from "../artifacts/lifes-assistant/src/lib/lifePreferences";
import { consumeAssistantPrompt, queueAssistantPrompt } from "../artifacts/lifes-assistant/src/lib/assistantPrompt";

const backend = vi.hoisted(() => ({
  initialize: vi.fn(), getLatestDraft: vi.fn(), getUserProfile: vi.fn(),
  getRecentBusinessRecords: vi.fn(), getOpenLoops: vi.fn(), onOpenLoopsChange: vi.fn(),
  getCurrentUser: vi.fn(), getRecentEvents: vi.fn(), saveDraft: vi.fn(),
  saveBusinessRecord: vi.fn(), deleteBusinessRecord: vi.fn(), trackEvent: vi.fn(),
  resolveOpenLoop: vi.fn(), snoozeOpenLoop: vi.fn(), makeTaskFromOpenLoop: vi.fn(),
  request: vi.fn(), updateBusinessRecord: vi.fn(),
}));
vi.mock("../artifacts/lifes-assistant/src/lib/backend", () => ({ firebaseBackend: backend, backend }));
vi.mock("../artifacts/lifes-assistant/src/components/HoldToTalk", () => ({ default: () => null }));
vi.mock("../artifacts/lifes-assistant/src/components/LifeRadarPanel", () => ({ default: () => null }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const loop = { id: "fictional-loop", title: "Review fictional garden plan", nextAction: "Check the saved garden plan", status: "open", priority: "medium", createdAt: 1, updatedAt: 1 };
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  backend.initialize.mockResolvedValue(undefined);
  backend.getLatestDraft.mockResolvedValue(null);
  backend.getUserProfile.mockResolvedValue({ mode: "everyday" });
  backend.getRecentBusinessRecords.mockResolvedValue([]);
  backend.getOpenLoops.mockResolvedValue([]);
  backend.onOpenLoopsChange.mockReturnValue(() => {});
  backend.getCurrentUser.mockReturnValue({ uid: "fictional-test-owner" });
  backend.getRecentEvents.mockResolvedValue([]);
  backend.saveDraft.mockResolvedValue(undefined);
  backend.saveBusinessRecord.mockResolvedValue("saved-fictional-memory");
  backend.trackEvent.mockResolvedValue(undefined);
  backend.updateBusinessRecord.mockResolvedValue(undefined);
  backend.request.mockImplementation(async path => {
    if (path === "/documents/query") return { documents: (await backend.getRecentBusinessRecords()).map(record => ({ id: record.id, data: record })) };
    if (path === "/assistant/settings") return { webSearchAvailable: true, webSearchEnabled: true, usage: { day: "2026-12-06", ownerExempt: false, limits: { dailyMessages: 200, dailyAttachments: 20 }, used: { messages: 0, attachments: 0 } } };
    return { ok: true };
  });
});
afterEach(cleanup);

describe("home Radar reliability from the imported draft fix", () => {
  it("never shows clear Radar or zero counts while loading", async () => {
    const pending = deferred<any[]>();
    backend.getOpenLoops.mockReturnValue(pending.promise);
    render(<Home userId="fictional-test-owner" onNavigate={vi.fn()} />);
    expect(screen.getByText("Checking what needs attention…")).toBeTruthy();
    expect(screen.queryByText("Nothing is slipping right now.")).toBeNull();
    expect(screen.getAllByText("–").length).toBeGreaterThanOrEqual(3);
    await act(async () => pending.resolve([]));
    expect(await screen.findByText("Nothing is slipping right now.")).toBeTruthy();
  });
  it("shows unavailable rather than all-clear when reading fails", async () => {
    backend.getOpenLoops.mockRejectedValue(new Error("offline"));
    render(<Home userId="fictional-test-owner" onNavigate={vi.fn()} />);
    expect(await screen.findByText("Could not check your open items.")).toBeTruthy();
    expect(screen.queryByText("Nothing is slipping right now.")).toBeNull();
    expect(screen.getAllByText("–").length).toBeGreaterThanOrEqual(3);
  });
  it("ignores an old refresh that resolves after a newer refresh", async () => {
    const old = deferred<any[]>();
    const latest = deferred<any[]>();
    backend.getOpenLoops.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    render(<Home userId="fictional-test-owner" onNavigate={vi.fn()} />);
    act(() => window.dispatchEvent(new Event("life-workspace-changed")));
    await act(async () => latest.resolve([loop]));
    expect(await screen.findByText(loop.title)).toBeTruthy();
    await act(async () => old.resolve([]));
    expect(screen.queryByText("Nothing is slipping right now.")).toBeNull();
    expect(screen.getByText(loop.title)).toBeTruthy();
  });
  it("ignores stale refresh failures too", async () => {
    const old = deferred<any[]>();
    backend.getOpenLoops.mockReturnValueOnce(old.promise).mockResolvedValueOnce([loop]);
    render(<Home userId="fictional-test-owner" onNavigate={vi.fn()} />);
    act(() => window.dispatchEvent(new Event("life-workspace-changed")));
    expect(await screen.findByText(loop.title)).toBeTruthy();
    await act(async () => old.reject(new Error("stale offline")));
    expect(screen.queryByText("Radar unavailable")).toBeNull();
  });
});

it("Radar failure is not an empty list and can be retried", async () => {
  backend.getOpenLoops.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([]);
  render(<Radar userId="fictional-test-owner" onNavigate={vi.fn()} />);
  expect(await screen.findByText("Radar is unavailable, not empty.")).toBeTruthy();
  expect(screen.queryByText("Nothing open right now.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry loading Radar" }));
  expect(await screen.findByText("Nothing open right now.")).toBeTruthy();
});

it("builds an evidence-grounded daily brief without calling AI", async () => {
  backend.getOpenLoops.mockResolvedValue([loop]);
  const fetchMock = vi.spyOn(globalThis, "fetch");
  render(<Brief />);
  fireEvent.click(screen.getByRole("button", { name: "Build my brief" }));
  expect(await screen.findByText(/Daily brief ready from saved workspace evidence/)).toBeTruthy();
  expect(screen.getByText(/Source: Radar: Review fictional garden plan/)).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("does not turn resolved or snoozed evidence into daily actions", () => {
  const text = buildWorkspaceBrief([], [
    { ...loop, status: "resolved", title: "Already resolved fictional item" },
    { ...loop, id: "later", status: "snoozed", snoozedUntil: 2000, title: "Snoozed fictional item" },
  ], 1000);
  expect(text).not.toContain("Already resolved fictional item");
  expect(text).not.toContain("Snoozed fictional item");
});

it("does not claim memory is empty when loading failed", async () => {
  backend.getRecentBusinessRecords.mockRejectedValue(new Error("offline"));
  render(<Memory />);
  expect(await screen.findByText("Could not load saved memory. It has not been deleted.")).toBeTruthy();
  expect(screen.queryByText("No persistent memories yet.")).toBeNull();
});

it("edits an explicitly saved memory without creating a second record", async () => {
  backend.getRecentBusinessRecords.mockResolvedValue([{ id: "memory-one", kind: "memory", data: { text: "Original fictional preference", category: "General" }, createdAt: 1 }]);
  render(<Memory />);
  await screen.findByText("Original fictional preference");
  fireEvent.click(screen.getByRole("button", { name: "Edit", exact: true }));
  fireEvent.change(screen.getByRole("textbox", { name: "Memory to save" }), { target: { value: "Edited fictional preference" } });
  fireEvent.click(screen.getByRole("button", { name: "Save memory changes" }));
  await waitFor(() => expect(backend.updateBusinessRecord).toHaveBeenCalledWith("memory-one", { text: "Edited fictional preference", category: "General" }));
  expect(backend.saveBusinessRecord).not.toHaveBeenCalled();
});

it("lets a user turn web search off and saves the real preference", async () => {
  render(<Memory />);
  const toggle = await screen.findByRole("checkbox", { name: /Allow live web search/ });
  fireEvent.click(toggle);
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("/assistant/settings", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ webSearchEnabled: false }) })));
});
it("restores the saved search preference if saving fails", async () => {
  const request = backend.request.getMockImplementation();
  backend.request.mockImplementation((path, options) => options?.method === "PATCH" && path === "/assistant/settings"
    ? Promise.reject(new Error("Fictional outage")) : request?.(path, options));
  render(<Memory />);
  const toggle = await screen.findByRole("checkbox", { name: /Allow live web search/ });
  fireEvent.click(toggle);
  await screen.findByText("Your search setting could not be saved. It has not changed.");
  expect((toggle as HTMLInputElement).checked).toBe(true);
});

it("can pause memory without deleting any stored records", async () => {
  render(<Memory />);
  const toggle = await screen.findByRole("checkbox", { name: /Use saved memory in new chats/ });
  await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false));
  fireEvent.click(toggle);
  await waitFor(() => expect(backend.saveDraft).toHaveBeenCalledWith("assistant-preferences", { memoryEnabled: false }));
  expect(backend.deleteBusinessRecord).not.toHaveBeenCalled();
});

it("keeps editable voice transcripts and saves only an explicit edit", () => {
  const onSave = vi.fn();
  render(<TranscriptViewer transcript={{ id: "fictional-audio", text: "Buy blue paint", createdAt: new Date(0) }} onSave={onSave} />);
  fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
  fireEvent.change(screen.getByPlaceholderText("Edit transcript..."), { target: { value: "Buy green paint" } });
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));
  expect(onSave).toHaveBeenCalledWith("Buy green paint");
});

it("isolates Radar handoff drafts by user and retains unidentified legacy data", async () => {
  localStorage.setItem("email_draft", "unidentified legacy data");
  await prepareRadarHandoff({ ...loop, linkedView: "email" } as any, "fictional-owner-a");
  expect(localStorage.getItem("email_draft:fictional-owner-a")).toContain(loop.title);
  expect(localStorage.getItem("email_draft:fictional-owner-b")).toBeNull();
  expect(localStorage.getItem("email_draft")).toBe("unidentified legacy data");
});

it.each(["everyday", "business", "mix"] as const)("keeps %s mode navigation usable without deleting tools", mode => {
  const preferences = normalizeLifePreferences({ mode });
  const candidates = ["radar", "chat", "tasks", "people", "memory", "brief", "search", "email", "quotes"].map(id => ({ id, label: id }));
  const visible = getVisibleTools(preferences, candidates);
  expect(visible.map(item => item.id).slice(0, 2)).toEqual(["radar", "chat"]);
  expect(modeConfig[mode].placeholderText.length).toBeGreaterThan(0);
  expect(visible.map(item => item.id)).toContain("memory");
  expect(visible.map(item => item.id)).toContain("search");
});

it("keeps fast capture usable when private browsing blocks local storage", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
  queueAssistantPrompt("fictional-owner-a", "Fictional reminder to water plants");
  expect(consumeAssistantPrompt("fictional-owner-b")).toBeNull();
  expect(consumeAssistantPrompt("fictional-owner-a")).toBe("Fictional reminder to water plants");
  expect(consumeAssistantPrompt("fictional-owner-a")).toBeNull();
});
