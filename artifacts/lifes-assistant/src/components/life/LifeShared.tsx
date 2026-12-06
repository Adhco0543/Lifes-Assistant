import { useState } from 'react';
import { useLife } from './LifeContext';
import type { OccurrenceData } from '../../lib/lifeApi';

export function PendingTray({ filter }: { filter?: (action: string) => boolean }) {
  const { pending, retry, discard } = useLife();
  const [busy, setBusy] = useState('');
  const shown = pending.filter((p) => !filter || filter(p.action));
  if (!shown.length) return null;
  return (
    <section className="lf-pending" aria-label="Changes awaiting confirmation" role="region">
      <strong>{shown.length} change{shown.length === 1 ? '' : 's'} awaiting confirmation</strong>
      {shown.map((p) => (
        <div key={p.requestId} className={p.conflict ? 'lf-pending-row conflict' : 'lf-pending-row'} role="alert">
          <div>
            <b>{p.label}</b>
            <small>{p.error}</small>
            {p.conflict && <details><summary>Show my unsaved change</summary><pre>{JSON.stringify(p.payload, null, 2)}</pre></details>}
          </div>
          <div className="lf-row-actions">
            <button type="button" className="lf-btn" disabled={busy === p.requestId} onClick={async () => { setBusy(p.requestId); await retry(p.requestId); setBusy(''); }}>
              {busy === p.requestId ? 'Sending…' : p.conflict ? 'Overwrite with mine' : 'Retry'}
            </button>
            <button type="button" className="lf-btn ghost" onClick={() => discard(p.requestId)}>Discard</button>
          </div>
        </div>
      ))}
    </section>
  );
}

export function SweepNotice() {
  const { sweepError, retrySweep } = useLife();
  const [busy, setBusy] = useState(false);
  if (!sweepError) return null;
  return (
    <div className="lf-notice warn" role="alert">
      <span>Reminder checks unavailable. Due reminders may not be shown until a check succeeds, so an empty list here does not mean nothing is due. ({sweepError})</span>
      <button type="button" className="lf-btn" disabled={busy} onClick={async () => { setBusy(true); await retrySweep(); setBusy(false); }}>{busy ? 'Checking…' : 'Retry'}</button>
    </div>
  );
}

export function LoadNotice() {
  const { status, error, reload, snapshot } = useLife();
  if (status === 'error') return (<>
    <SweepNotice />
    <div className="lf-notice warn" role="alert">
      <span>{error} {snapshot ? 'Showing the last copy that loaded.' : 'Nothing has been cleared.'}</span>
      <button type="button" className="lf-btn" onClick={() => void reload()}>Retry</button>
    </div>
  </>);
  return <SweepNotice />;
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return <div className="lf-skeleton" aria-busy="true" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <span key={i} />)}</div>;
}

export function formatDue(ms: number, timeZone?: string) {
  try {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'short' }).format(ms);
  } catch { return new Date(ms).toLocaleString(); }
}

export function ReminderBanner({ onOpen }: { onOpen: () => void }) {
  const { snapshot, run, sweepError } = useLife();
  const due = (snapshot?.records.reminder_occurrence || []).filter((r) => (r.data as OccurrenceData).status === 'due');
  if (!due.length) return sweepError ? <SweepNotice /> : null;
  const first = due[0].data as OccurrenceData;
  return (
    <><SweepNotice /><div className="lf-banner" role="status" aria-live="polite">
      <span className="lf-banner-dot" aria-hidden="true" />
      <span className="lf-banner-text"><b>Due: {first.title}</b>{due.length > 1 ? ` and ${due.length - 1} more` : ''} <small>{formatDue(first.dueAt, first.timeZone)}</small></span>
      <button type="button" className="lf-btn" onClick={() => void run('reminder.done', { reminderId: first.reminderId, occurrenceId: due[0].id }, `Mark "${first.title}" done`)}>Done</button>
      <button type="button" className="lf-btn ghost" onClick={() => void run('reminder.snooze', { reminderId: first.reminderId, minutes: 10 }, `Snooze "${first.title}"`)}>Snooze 10 min</button>
      <button type="button" className="lf-btn ghost" onClick={onOpen}>Open reminders</button>
    </div></>
  );
}
