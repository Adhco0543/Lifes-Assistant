import { useEffect, useState } from "react";
import { backend } from "../lib/backend";

type Settings = {
  webSearchEnabled: boolean; webSearchAvailable: boolean;
  usage: {
    day: string; ownerExempt: boolean;
    limits: { dailyMessages: number; dailyAttachments: number };
    used: { messages: number; attachments: number; input_tokens: string | null; output_tokens: string | null };
  };
};
export default function AssistantPreferences() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState("");
  const [dailyMessages, setDailyMessages] = useState(200);
  const [dailyAttachments, setDailyAttachments] = useState(20);
  const load = async () => {
    try { setSettings(await backend.request("/assistant/settings")); setError(""); }
    catch { setError("Search settings and usage are temporarily unavailable."); }
  };
  useEffect(() => { void load(); }, []);
  const toggle = async () => {
    if (!settings) return;
    const previous = settings;
    setBusy(true); setError("");
    setSettings({ ...previous, webSearchEnabled: !previous.webSearchEnabled });
    try {
      await backend.request("/assistant/settings", { method: "PATCH", body: JSON.stringify({ webSearchEnabled: !previous.webSearchEnabled }) });
    } catch { setSettings(previous); setError("Your search setting could not be saved. It has not changed."); }
    finally { setBusy(false); }
  };
  const saveAllowance = async () => {
    setBusy(true); setError("");
    try {
      await backend.request("/assistant/allowances", { method: "PATCH", body: JSON.stringify({ userId: target.trim(), dailyMessages, dailyAttachments }) });
      setError("Allowance saved.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Allowance could not be saved."); }
    finally { setBusy(false); }
  };
  return <section aria-label="Assistant search and usage" style={{ padding: 20, border: "1px solid #555", borderRadius: 14, margin: "20px 0", color: "#ececec" }}>
    <h2 style={{ fontSize: "1rem", marginTop: 0 }}>Web search and usage</h2>
    {!settings ? <p role="status">{error || "Loading settings and usage…"}</p> : <>
      <label><input type="checkbox" checked={settings.webSearchEnabled} disabled={busy || !settings.webSearchAvailable} onChange={() => void toggle()} /> Allow live web search with sources</label>
      <p style={{ color: "#bdbdbd", fontSize: ".85rem" }}>Turning this off stops future web searches. Saved replies keep their source links.</p>
      <p>{settings.usage.used.messages} AI requests · {settings.usage.used.attachments} attachments today</p>
      <p style={{ color: "#bdbdbd", fontSize: ".85rem" }}>{settings.usage.ownerExempt ? "Verified owner: exempt from usage limits." : `Daily allowance: ${settings.usage.limits.dailyMessages} AI requests and ${settings.usage.limits.dailyAttachments} attachments. Resets at 00:00 UTC.`} Requests include chat, dictation and Radar extraction. Retrieving a completed reply does not count again.</p>
      <button type="button" onClick={() => void load()} disabled={busy}>Refresh usage</button>
      {settings.usage.ownerExempt && <details style={{ marginTop: 14 }}><summary>Owner allowance controls</summary>
        <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
          <label>Workspace user ID <input aria-label="Allowance user ID" value={target} onChange={e => setTarget(e.target.value)} /></label>
          <label>Daily AI requests <input type="number" min={0} max={1000000} value={dailyMessages} onChange={e => setDailyMessages(Number(e.target.value))} /></label>
          <label>Daily attachments <input type="number" min={0} max={1000000} value={dailyAttachments} onChange={e => setDailyAttachments(Number(e.target.value))} /></label>
          <button type="button" onClick={() => void saveAllowance()} disabled={busy || !target.trim()}>Save user allowance</button>
        </div>
      </details>}
    </>}
    {error && settings && <p role="status">{error}</p>}
    {!settings && error && <button type="button" onClick={() => void load()}>Retry settings</button>}
    <style jsx>{`
      button { background: #343434; color: #f4f4f4; border: 1px solid #777; border-radius: 8px; min-height: 40px; padding: 8px 12px; }
      button:disabled { opacity: .6; cursor: wait; }
      input:not([type="checkbox"]) { display: block; width: 100%; box-sizing: border-box; min-height: 42px; background: #252525; color: #f4f4f4; border: 1px solid #777; border-radius: 8px; padding: 8px; margin-top: 5px; }
      input:focus-visible, button:focus-visible, summary:focus-visible { outline: 2px solid #d9c9ff; outline-offset: 3px; }
    `}</style>
  </section>;
}
