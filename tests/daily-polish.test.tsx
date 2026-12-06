import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Markdown from "../artifacts/lifes-assistant/src/components/MarkdownLite";
import LegalPage from "../artifacts/lifes-assistant/src/app/LegalPage";
import PrivacyControls from "../artifacts/lifes-assistant/src/components/PrivacyControls";
import { parseMarkdown, markdownToPlainText } from "../artifacts/lifes-assistant/src/lib/markdownLite";
import { backend } from "../artifacts/lifes-assistant/src/lib/backend";

const request = vi.hoisted(() => vi.fn());
const actor = vi.hoisted(() => ({ uid: "fictional-a" }));
vi.mock("../artifacts/lifes-assistant/src/lib/authenticatedFetch", () => ({ authenticatedFetch: request }));
vi.mock("../artifacts/lifes-assistant/src/lib/backend", () => ({ backend: { getCurrentUser: () => actor, finishAccountDeletion: vi.fn() } }));
beforeEach(() => { vi.clearAllMocks(); actor.uid = "fictional-a"; });
afterEach(cleanup);
describe("daily-use markdown and data controls", () => {
  it("discards an old account export after switching accounts", async () => {
    let complete!: (value: Response) => void;
    request.mockImplementation(() => new Promise<Response>(resolve => { complete = resolve; }));
    render(<PrivacyControls />);
    fireEvent.click(screen.getByRole("button", { name: "Download my data" }));
    actor.uid = "fictional-b";
    complete(new Response("{}"));
    await waitFor(() => expect((screen.getByRole("button", { name: "Download my data" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("does not sign out a new account when an old deletion finishes", async () => {
    let complete!: (value: Response) => void;
    request.mockImplementation(() => new Promise<Response>(resolve => { complete = resolve; }));
    render(<PrivacyControls />);
    fireEvent.click(screen.getByRole("button", { name: "Delete my account", exact: true }));
    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "DELETE MY ACCOUNT" } });
    fireEvent.click(screen.getByRole("button", { name: "Permanently delete account" }));
    actor.uid = "fictional-b";
    complete(new Response("{}"));
    await waitFor(() => expect((screen.getByRole("button", { name: "Permanently delete account" }) as HTMLButtonElement).disabled).toBe(false));
    expect(backend.finishAccountDeletion).not.toHaveBeenCalled();
  });
  it("renders semantic tables and preserves them in plain text", () => {
    const text = "| Item | Price |\n| --- | ---: |\n| Fictional seed | £4 |";
    expect(parseMarkdown(text)[0].type).toBe("table");
    render(<Markdown text={text} />);
    expect(screen.getByRole("columnheader", { name: "Item" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "£4" })).toBeTruthy();
    expect(markdownToPlainText(text)).toContain("Fictional seed | £4");
  });
  it("keeps code horizontally scrollable with an explicit copy action", () => {
    render(<Markdown text={'```js\nconst fictional = "<script>not executed</script>";\n```'} />);
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
    expect(screen.getByLabelText("Scrollable code").tagName).toBe("PRE");
    expect(document.querySelector("script")).toBeNull();
  });
  it("renders public legal drafts with supplied operator details and no API requests", () => {
    render(<LegalPage kind="privacy" />);
    expect(screen.getByRole("heading", { name: "Privacy policy", level: 1 })).toBeTruthy();
    expect(screen.getByText(/Whiskey Bent and Hell Bound LLC \(WBHB\)/)).toBeTruthy();
    expect(screen.getByText("adh@wbhb666.com")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Terms of use" })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
  it("never submits account removal before exact typed confirmation", () => {
    render(<PrivacyControls />);
    fireEvent.click(screen.getByRole("button", { name: "Delete my account", exact: true }));
    const confirm = screen.getByRole("button", { name: "Permanently delete account" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "delete" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "DELETE MY ACCOUNT" } });
    expect(confirm.disabled).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
  it("shows a safe retry state when account removal cannot be confirmed", async () => {
    request.mockResolvedValue(new Response("{}", { status: 503 }));
    render(<PrivacyControls pending />);
    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "DELETE MY ACCOUNT" } });
    fireEvent.click(screen.getByRole("button", { name: "Permanently delete account" }));
    await waitFor(() => expect(screen.getByText(/could not be confirmed/)).toBeTruthy());
    expect(request.mock.calls[0][1].method).toBe("DELETE");
  });
});
