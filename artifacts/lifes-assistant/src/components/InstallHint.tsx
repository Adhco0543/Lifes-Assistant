import { useEffect, useState } from "react";
import { hasInstallPrompt, promptInstall } from "../lib/installApp";
export default function InstallHint() {
  const [available, setAvailable] = useState(hasInstallPrompt());
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const update = () => setAvailable(hasInstallPrompt());
    window.addEventListener("life-install-ready", update);
    return () => window.removeEventListener("life-install-ready", update);
  }, []);
  if (window.matchMedia("(display-mode: standalone)").matches) return null;
  return <section aria-label="Install app" style={{ marginTop: 24, color: "#ddd" }}>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Install app</button>
    {open && <div><p>On iPhone or iPad, open this app in Safari, choose Share, then Add to Home Screen.</p>
      {import.meta.env.DEV && <p>The offline shell is enabled in the production build, not this live-editing preview.</p>}
      <p>On Android, use your browser’s Install app or Add to Home screen menu. A secure connection and a supporting browser are required.</p>
      {available && <button type="button" onClick={() => void promptInstall()}>Install on this device</button>}
      <p>Installing does not grant device permissions. Reconnect and press Send yourself after an offline interruption.</p></div>}
  </section>;
}
