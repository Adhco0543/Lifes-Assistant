import { useState } from "react";
import { backend } from "../lib/backend";
import { authenticatedFetch } from "../lib/authenticatedFetch";

const api = (path: string) => import.meta.env.BASE_URL.replace(/\/$/, "") + "/api" + path;
export function LegalLinks() {
  return <nav aria-label="Legal information" style={{ display: "flex", flexWrap: "wrap", gap: 16, marginTop: 20 }}>
    <a href={`${import.meta.env.BASE_URL}privacy`}>Privacy policy</a>
    <a href={`${import.meta.env.BASE_URL}terms`}>Terms of use</a>
  </nav>;
}
export default function PrivacyControls({ pending = false }: { pending?: boolean }) {
  const [confirming, setConfirming] = useState(pending);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  async function download() {
    const owner = backend.getCurrentUser()?.uid;
    setBusy("export"); setError(""); setStatus("");
    try {
      const response = await authenticatedFetch(api("/account/export"), { cache: "no-store" });
      if (!response.ok) throw new Error("Your data could not be downloaded. Please retry.");
      const blob = await response.blob();
      if (!owner || backend.getCurrentUser()?.uid !== owner) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `lifes-assistant-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setStatus("Your JSON download is ready. Keep it somewhere private.");
    } catch { setError("Your data could not be downloaded. Please retry. Nothing was deleted."); }
    finally { setBusy(""); }
  }
  async function remove() {
    if (confirmation !== "DELETE MY ACCOUNT" || busy) return;
    const owner = backend.getCurrentUser()?.uid;
    if (!owner) return;
    setBusy("delete"); setError("");
    try {
      const response = await authenticatedFetch(api("/account"), {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmation }),
      });
      if (!response.ok) throw new Error();
      if (backend.getCurrentUser()?.uid !== owner) return;
      await backend.finishAccountDeletion(owner);
      if (!backend.getCurrentUser() || backend.getCurrentUser()?.uid === owner) window.location.assign(import.meta.env.BASE_URL);
    } catch {
      if (backend.getCurrentUser()?.uid !== owner) return;
      window.dispatchEvent(new Event("life-account-removal-pending"));
      setError("Account removal could not be confirmed. It may be partly complete. Retry to finish removing it; your other workspace actions are blocked once removal starts.");
      setConfirming(true);
    } finally { setBusy(""); }
  }
  return <section aria-label="Your data" className="privacy-controls">
    <h3>{pending ? "Finish removing your account" : "Your data"}</h3>
    {pending && <p role="alert">Account removal was requested. Your workspace is blocked so old requests cannot restore deleted data. Retry below to finish removing your sign-in account.</p>}
    <p>Download a JSON file containing all your saved account documents, conversations and messages, records, settings, memory, receipts, drafts and AI usage counters. Connection credentials stay encrypted. Passwords, sign-in sessions and this device’s temporary drafts are not included.</p>
    <button type="button" onClick={() => void download()} disabled={Boolean(busy) || pending}>{busy === "export" ? "Preparing download…" : "Download my data"}</button>
    <hr />
    <h3>Delete my account</h3>
    <p>Permanently remove your data from this app’s database and remove your sign-in account. This cannot be undone in the app. Download your data first. Existing database backups may retain earlier copies until their retention expires.</p>
    <p>This does not delete anything in connected Google or GitHub accounts. Stored connection tokens are removed; you can also revoke the connection with that provider.</p>
    {!confirming ? <button type="button" className="danger" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>Delete my account</button> :
      <form onSubmit={event => { event.preventDefault(); void remove(); }}>
        <label htmlFor="account-delete-confirmation">Type <strong>DELETE MY ACCOUNT</strong> to confirm</label>
        <input id="account-delete-confirmation" autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={Boolean(busy)} />
        <div className="privacy-actions"><button type="submit" className="danger" disabled={confirmation !== "DELETE MY ACCOUNT" || Boolean(busy)}>{busy === "delete" ? "Removing account…" : "Permanently delete account"}</button>
          {!pending && <button type="button" disabled={Boolean(busy)} onClick={() => { setConfirming(false); setConfirmation(""); }}>Cancel</button>}</div>
      </form>}
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <LegalLinks />
    <style jsx>{`
      .privacy-controls { margin-top: 24px; min-width: 0; color: #e8e8e8; }
      h3 { margin: 20px 0 10px; } p { color: #c4c4c4; font-size: 14px; line-height: 1.65; }
      hr { border: 0; border-top: 1px solid #555; margin: 28px 0; }
      button { min-height: 44px; padding: 10px 16px; background: #353535; color: #fff; border: 1px solid #777; border-radius: 10px; }
      button:disabled { opacity: .5; cursor: not-allowed; }
      .danger { border-color: #fda4af; color: #fecdd3; background: #432c31; }
      form, label { display: grid; gap: 12px; } input { width: 100%; box-sizing: border-box; min-height: 44px; border: 1px solid #999; border-radius: 8px; background: #222; color: white; padding: 12px; font-size: 16px; }
      .privacy-actions { display: flex; flex-wrap: wrap; gap: 12px; }
      [role=alert] { color: #fecdd3; }
    `}</style>
  </section>;
}
