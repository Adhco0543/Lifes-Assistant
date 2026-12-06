import './life.css';
import { usageOnDevice } from '../../lib/lifeUsage';
import { useOptionalLife } from './LifeContext';
import { formatDue, SweepNotice } from './LifeShared';
import type { LifeRecord, ListData, ReminderData, TrackerData, TrackerEntryData, OccurrenceData } from '../../lib/lifeApi';

export default function LifeHomeStrip({ onNavigate }: { onNavigate: (view: string) => void }) {
  const life = useOptionalLife();
  if (!life) return null;
  const { snapshot, status, run, reload } = life;

  if (!snapshot) {
    return status === 'error'
      ? <div className="lf-notice warn" role="alert" style={{ marginTop: 18 }}><span>Lists, reminders and trackers could not load. Nothing was cleared.</span><button type="button" className="lf-btn" onClick={() => void reload()}>Retry</button></div>
      : <div className="lf-skeleton" style={{ marginTop: 18 }} aria-busy="true" aria-label="Loading lists and reminders"><span /></div>;
  }

  const usage = usageOnDevice(life.uid);
  const lists = (snapshot.records.list as LifeRecord<ListData>[]).slice().sort((a, b) => (usage[b.id] || 0) - (usage[a.id] || 0) || b.updatedAt - a.updatedAt).slice(0, 3);
  const entries = snapshot.records.tracker_entry as LifeRecord<TrackerEntryData>[];
  const trackers = (snapshot.records.tracker as LifeRecord<TrackerData>[]).slice().sort((a, b) => {
    const last = (id: string) => Math.max(0, ...entries.filter((e) => e.data.trackerId === id).map((e) => e.updatedAt));
    return (usage[b.id] || 0) - (usage[a.id] || 0) || last(b.id) - last(a.id);
  }).slice(0, 3);
  const today = new Date().toDateString();
  const due = (snapshot.records.reminder_occurrence as LifeRecord<OccurrenceData>[]).filter((o) => o.data.status === 'due');
  const todays = (snapshot.records.reminder as LifeRecord<ReminderData>[]).filter((r) => r.data.status === 'active' && r.data.nextAt && new Date(r.data.nextAt).toDateString() === today)
    .sort((a, b) => (a.data.nextAt || 0) - (b.data.nextAt || 0)).slice(0, 4);
  const showInvite = !snapshot.tailoring && !snapshot.invitationDismissed;
  const empty = !lists.length && !trackers.length && !todays.length && !due.length;

  return (
    <>
      {life.sweepError && <div style={{ marginTop: 18 }}><SweepNotice /></div>}
      {showInvite && (
        <section className="lf-invite" aria-label="Tailor Bella">
          <div>
            <strong>Want Bella to fit how you actually work?</strong>
            <p>Describe your day once. Bella suggests tools, starter lists and trackers. You review everything before it is saved.</p>
          </div>
          <div className="lf-row-actions">
            <button type="button" className="lf-btn" onClick={() => { try { sessionStorage.setItem('settings-open-category', 'tailoring'); } catch { /* optional */ } onNavigate('settings'); window.dispatchEvent(new CustomEvent('settings-category', { detail: 'tailoring' })); }}>Tailor Bella</button>
            <button type="button" className="lf-btn ghost" onClick={() => void run('tailoring.dismiss', {}, 'Dismiss tailoring invitation')}>No thanks</button>
          </div>
        </section>
      )}
      {!empty && (
        <section style={{ marginTop: 22 }} aria-label="Lists, trackers and reminders">
          <span className="lf-eyebrow">At hand</span>
          <div className="lf-tile-row" style={{ marginTop: 8 }}>
            {due.map((o) => <button key={o.id} type="button" className="lf-tile" style={{ borderColor: '#7a6440' }} onClick={() => onNavigate('reminders')}><span className="lf-chip amber" style={{ justifySelf: 'start' }}>Due now</span><b>{o.data.title}</b><small>{formatDue(o.data.dueAt, o.data.timeZone)}</small></button>)}
            {todays.map((r) => <button key={r.id} type="button" className="lf-tile" onClick={() => onNavigate('reminders')}><small>Today</small><b>{r.data.title}</b><small>{formatDue(r.data.nextAt as number, r.data.timeZone)}</small></button>)}
            {lists.map((l) => <button key={l.id} type="button" className="lf-tile" onClick={() => { try { sessionStorage.setItem(`life-list-selected:${life.uid}`, l.id); } catch { /* optional */ } onNavigate('lists'); }}><small>List</small><b>{l.data.title}</b><small>{l.data.items.filter((i) => !i.checked).length} to get</small></button>)}
            {trackers.map((t) => <button key={t.id} type="button" className="lf-tile" onClick={() => onNavigate('trackers')}><small>Tracker</small><b>{t.data.title}</b><small>{entries.filter((e) => e.data.trackerId === t.id && !e.data.done).length} open</small></button>)}
          </div>
        </section>
      )}
    </>
  );
}
