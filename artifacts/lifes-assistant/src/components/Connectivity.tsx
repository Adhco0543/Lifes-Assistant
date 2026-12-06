import { useEffect, useState } from "react";
export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return online;
}
export function OfflineBanner() {
  return useOnline() ? null : <aside role="status" style={{ position: "fixed", inset: "0 0 auto", zIndex: 10000, background: "#443821", color: "#fff0cb", padding: "10px 16px", textAlign: "center", fontSize: 14 }}>
    You’re offline. Your unsent text stays here. Reconnect, then choose Send; nothing sends automatically.
  </aside>;
}
export function OfflineShell() {
  const online = useOnline();
  return <main className="viewport-scroll" style={{ padding: "48px 24px", maxWidth: 640, margin: "auto", color: "#eee" }}>
    <h1>Life’s Assistant</h1><h2>You’re offline</h2>
    <p>Your app shell is available. Reconnect and sign in to open your private workspace and restore any unsent draft in this tab.</p>
    <p>Nothing is queued or sent automatically, and private conversations are not cached for offline viewing.</p>
    <button disabled={!online} onClick={() => window.location.reload()}>{online ? "Reconnect to workspace" : "Waiting for connection…"}</button>
  </main>;
}
