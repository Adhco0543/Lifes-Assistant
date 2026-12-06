import { useState } from 'react';
import './life.css';
import { useLife } from './LifeContext';
import { LoadNotice, PendingTray } from './LifeShared';
import TailoringEditor from './TailoringEditor';
import { setNotifications, TOOL_LABELS, type Setup } from '../../lib/lifeApi';

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export function NotificationSettings() {
  const { snapshot, reload } = useLife();
  const n = snapshot?.notifications;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const isIOS = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true);
  const browserSupports = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  const enable = async () => {
    setBusy(true); setMessage('');
    try {
      if (!n?.publicKey) throw new Error('This server has no push key configured.');
      // Only now, on an explicit tap, ask permission and register the existing worker if none is active.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notifications were not allowed in this browser. You can change that in browser settings.');
      let registration = await navigator.serviceWorker.getRegistration();
      if (!registration) {
        await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}service-worker.js`, { scope: import.meta.env.BASE_URL, updateViaCache: 'none' });
        registration = await navigator.serviceWorker.ready;
      }
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(n.publicKey) });
      await setNotifications({ enabled: true, subscription: subscription.toJSON() });
      setMessage('This browser is subscribed. Delivery to this device has not been verified, and alerts may not arrive while the app is closed.');
      await reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not turn on push.'); }
    setBusy(false);
  };

  const disable = async () => {
    setBusy(true); setMessage('');
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      const sub = await registration?.pushManager.getSubscription();
      await sub?.unsubscribe().catch(() => false);
      await setNotifications({ enabled: false });
      setMessage('Push alerts are off for this account.');
      await reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not turn off push.'); }
    setBusy(false);
  };

  return (
    <div className="lf-card lf-stack" aria-label="Reminder alert channels">
      <h3 style={{ margin: 0 }}>Reminder alerts</h3>
      <p className="lf-muted">In-app reminders work while Life's Assistant is open. Other channels only work when shown as available.</p>
      <div className="lf-chip-row">
        <span className={n?.inAppActive !== false ? 'lf-chip mint' : 'lf-chip'}>In app: {!n ? 'checking' : n.inAppActive === false ? 'off' : 'on while open'}</span>
        <span className="lf-chip">Background: {!n ? 'checking' : n.backgroundActive ? 'active' : 'not running'}</span>
        <span className="lf-chip">Browser permission: {typeof Notification === 'undefined' ? 'unsupported' : Notification.permission === 'default' ? 'not asked' : Notification.permission}</span>
        <span className="lf-chip">Delivery: {n?.pushDeliveryVerified ? 'verified' : 'not verified'}</span>
        <span className={n?.pushConfigured ? 'lf-chip mint' : 'lf-chip'}>Push: {!n ? 'checking' : !n.pushConfigured ? 'not configured on server' : n.pushSubscribed ? 'on' : 'off'}</span>
        <span className={n?.emailConfigured ? 'lf-chip mint' : 'lf-chip'}>Email: {!n ? 'checking' : n.emailConfigured ? 'configured' : 'not configured'}</span>
      </div>
      <p className="lf-muted">{n?.backgroundNotice || 'No background scheduler is running, so reminders are checked only while this app is open.'} Configured means the server has a push key; subscribed means this browser agreed; neither proves an alert reached your device.</p>
      {isIOS && !standalone && <p className="lf-notice warn" style={{ margin: 0 }}>On iPhone and iPad, push only works after you add Life's Assistant to your Home Screen (Share, then Add to Home Screen) and open it from there.</p>}
      {n?.pushConfigured && !browserSupports && <p className="lf-muted">This browser does not support push notifications.</p>}
      {n?.pushConfigured && browserSupports && (
        n.pushSubscribed
          ? <button type="button" className="lf-btn ghost" disabled={busy} onClick={() => void disable()}>{busy ? 'Working…' : 'Turn off push'}</button>
          : <button type="button" className="lf-btn" disabled={busy} onClick={() => void enable()}>{busy ? 'Working…' : 'Turn on push for this device'}</button>
      )}
      {message && <p className="lf-muted" role="status">{message}</p>}
    </div>
  );
}

export default function TailoringSettings({ mode }: { mode: Setup['mode'] }) {
  const { snapshot, run } = useLife();
  const setup = snapshot?.tailoring || null;
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState('');

  return (
    <div className="lf-stack">
      <LoadNotice />
      <PendingTray filter={(a) => a.startsWith('tailoring.')} />
      {message && <div className="lf-notice info" role="status"><span>{message}</span></div>}
      {editing ? (
        <TailoringEditor mode={mode} initial={setup} confirmLabel="Save my setup" onCancel={() => setEditing(false)}
          onConfirm={async (next) => {
            const result = await run('tailoring.apply', { confirmed: true, setup: next }, 'Save how Bella works for me');
            if (result) { setEditing(false); setMessage('Saved. Your home screen now follows this setup.'); return true; }
            return false;
          }} />
      ) : setup ? (
        <div className="lf-card lf-stack">
          <div><span className="lf-eyebrow">Current setup</span><h3 style={{ margin: '6px 0 0' }}>{setup.roleSummary}</h3></div>
          <p className="lf-muted">Tools first: {setup.toolOrder.filter((t) => !setup.hiddenTools.includes(t)).slice(0, 5).map((t) => TOOL_LABELS[t] || t).join(', ')}.{setup.hiddenTools.length ? ` Hidden: ${setup.hiddenTools.map((t) => TOOL_LABELS[t] || t).join(', ')}.` : ''}</p>
          {setup.radarFocus.length > 0 && <div className="lf-chip-row">{setup.radarFocus.map((r) => <span key={r} className="lf-chip mint">{r}</span>)}</div>}
          <p className="lf-muted">Your pins and hides under Assistant still take priority over this setup.</p>
          <div className="lf-row-actions">
            <button type="button" className="lf-btn" onClick={() => setEditing(true)}>Edit setup</button>
            <button type="button" className="lf-btn danger" onClick={async () => {
              if (!window.confirm('Go back to the standard layout for your mode? Your lists, trackers and reminders stay.')) return;
              const r = await run('tailoring.reset', {}, 'Reset how Bella works for me');
              if (r) setMessage('Setup removed. Your lists, trackers and reminders were kept.');
            }}>Reset to mode defaults</button>
          </div>
        </div>
      ) : (
        <div className="lf-empty">
          <strong>Using the standard layout for your mode</strong>
          <span>Tell Bella what your days look like and review a setup that fits a receptionist, carpenter, parent or student.</span>
          <button type="button" className="lf-btn" onClick={() => setEditing(true)}>Tailor Bella</button>
        </div>
      )}
      <NotificationSettings />
    </div>
  );
}
