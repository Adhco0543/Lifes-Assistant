import React from "react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Onboarding from "../artifacts/lifes-assistant/src/components/Progressiveonboarding";

vi.mock("../artifacts/lifes-assistant/src/lib/backend", () => ({
  firebaseBackend: { getCurrentUser: () => null, saveDraft: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../artifacts/lifes-assistant/src/lib/profile", () => ({ updateUserProfile: vi.fn().mockResolvedValue(undefined) }));
const source = (path: string) => readFileSync(`artifacts/lifes-assistant/src/${path}`, "utf8");
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(callback, 0));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("bounded viewport layout contract", () => {
  it("keeps actions outside the scrollable question, with no oversized shell minimum", () => {
    const { container } = render(<Onboarding userId="test_layout" />);
    const panel = container.querySelector(".setup-panel")!;
    expect(panel.lastElementChild?.tagName).toBe("FOOTER");
    expect(container.querySelector(".setup-content footer")).toBeNull();
    const css = source("components/Progressiveonboarding.tsx");
    expect(css).not.toMatch(/min-height:\s*650px/);
    expect(css).toMatch(/\.setup-content\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/s);
    expect(css).toMatch(/footer\s*\{[^}]*flex:\s*0 0 auto/s);
    expect(css).toContain("env(safe-area-inset-bottom)");
    expect(css).toContain("height: 100vh;");
    expect(css).toContain("height: 100dvh;");
  });
  it("selects without auto-advancing, focuses Continue, and allows Enter on a selected option", async () => {
    render(<Onboarding userId="test_layout" />);
    const mix = screen.getByRole("button", { name: /Mix of both/ });
    fireEvent.click(mix);
    expect(screen.getByText("Mix of both selected.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Continue", exact: true })));
    expect(screen.getByRole("heading", { name: /How do you mostly/ })).toBeTruthy();
    fireEvent.keyDown(mix, { key: "Enter" });
    expect(screen.getByRole("heading", { name: /Want Bella to fit how you work/ })).toBeTruthy();
  });
  it("requires a bounded scrollport on standalone auth, legal, loading and recovery screens", () => {
    for (const path of ["app/LegalPage.tsx", "app/error.tsx", "app/not-found.tsx", "components/ManagedAuth.tsx", "components/LoadingSkeleton.tsx", "components/error-boundary.tsx"]) {
      expect(source(path), path).toContain("viewport-scroll");
    }
    expect(source("accessibility.css")).toMatch(/\.viewport-scroll\s*\{[^}]*height:\s*100vh;[^}]*height:\s*100dvh;[^}]*overflow-y:\s*auto/s);
    expect(source("components/AuthForm.tsx")).toContain("overflow-y: auto");
    for (const name of ["SettingsHub", "MemoryCenter", "ConnectionsHub", "TasksView", "ActionLedger"]) {
      expect(source(`components/${name}.tsx`), name).toMatch(/overflow(?:-y:\s*auto|Y:\s*'auto')/);
    }
    expect(source("accessibility.css")).toMatch(/dialog\s*\{[^}]*100dvh[^}]*overflow-y:\s*auto/s);
  });
});
