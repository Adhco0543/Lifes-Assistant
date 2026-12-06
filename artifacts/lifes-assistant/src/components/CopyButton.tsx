import { useState } from "react";
export default function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [status, setStatus] = useState("");
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
    <button type="button" aria-label={label} onClick={() => {
      if (!navigator.clipboard) { setStatus("Copy unavailable. Select and copy the text manually."); return; }
      void navigator.clipboard.writeText(text).then(() => setStatus("Copied")).catch(() => setStatus("Copy unavailable. Select and copy the text manually."));
    }} style={{ minHeight: 44, padding: "8px 12px", border: "1px solid #777", borderRadius: 8, color: "#eee", background: "#303030" }}>{label}</button>
    <small role="status">{status}</small>
  </span>;
}
