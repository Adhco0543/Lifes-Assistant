import { useMemo, useState } from 'react';
import './life.css';
import { useLife } from './LifeContext';
import { LoadNotice, PendingTray, Skeleton, formatDue } from './LifeShared';
import type { LifeRecord, OccurrenceData, ReminderData, Repeat } from '../../lib/lifeApi';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const REPEATS: Array<[Repeat, string]> = [['once', 'Once'], ['daily', 'Every day'], ['weekdays', 'Weekdays (Mon to Fri)'], ['weekly', 'Weekly on chosen days'], ['monthly', 'Monthly on this date'], ['yearly', 'Yearly on this date']];

function zoneList(): string[] {
  try { const fn = (Intl as any).supportedValuesOf; if (fn) return fn('timeZone'); } catch { /* fallback */ }
  return ['UTC', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Australia/Sydney', 'Asia/Tokyo'];
}

function wallParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(ms);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
}

/** Returns the instant a wall-clock time occurs in a zone, or null if it does not exist (DST gap). */
export function zonedToEpoch(local: string, timeZone: string): number | null {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  try {
    const target = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    let guess = target;
    for (let i = 0; i < 3; i++) guess = guess - (wallParts(guess, timeZone) - target);
    return wallParts(guess, timeZone) === target ? guess : null;
  } catch { return null; }
}

function defaultLocal() {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type Form = { id?: string; version?: string; title: string; date: string; time: string; timeZone: string; repeat: Repeat; weekDays: number[]; push: boolean; email: boolean };
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
function blankForm(): Form { const [date, time] = defaultLocal().split('T'); return { title: '', date, time, timeZone: deviceZone(), repeat: 'once', weekDays: [], push: false, email: false }; }

function describeRepeat(r: Pick<ReminderData, 'repeat' | 'weekDays'>) {
  if (r.repeat === 'weekly') return `Weekly on ${(r.weekDays || []).sort().map((d) => DAYS[d - 1]).join(', ') || 'no days chosen'}`;
  return REPEATS.find(([v]) => v === r.repeat)?.[1] || r.repeat;
}

export default function RemindersView() {
  const { snapshot, status, run } = useLife();
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const zones = useMemo(zoneList, []);
  const notifications = snapshot?.notifications;
  const reminders = (snapshot?.records.reminder || []) as LifeRecord<ReminderData>[];
  const due = ((snapshot?.records.reminder_occurrence || []) as LifeRecord<OccurrenceData>[]).filter((o) => o.data.status === 'due').sort((a, b) => a.data.dueAt - b.data.dueAt);
  const active = reminders.filter((r) => r.data.status === 'active').sort((a, b) => (a.data.nextAt ?? Infinity) - (b.data.nextAt ?? Infinity));
  const finished = reminders.filter((r) => r.data.status !== 'active').sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20);

  const local = form ? `${form.date}T${form.time}` : '';
  const instant = form ? zonedToEpoch(local, form.timeZone) : null;
  const weeklyInvalid = form?.repeat === 'weekly' && form.weekDays.length === 0;

  const save = async () => {
    if (!form) return;
    if (!form.title.trim()) { setError('Give the reminder a short title.'); return; }
    if (instant === null) { setError('That time does not exist in this time zone (clocks change). Pick another time.'); return; }
    if (weeklyInvalid) { setError('Pick at least one day for a weekly reminder.'); return; }
    if (form.repeat === 'once' && instant < Date.now()) { setError('That time has already passed.'); return; }
    setError('');
    const payload = {
      ...(form.id ? { id: form.id, version: form.version } : {}),
      title: form.title.trim(), localDateTime: local, timeZone: form.timeZone, repeat: form.repeat,
      weekDays: form.repeat === 'weekly' ? form.weekDays : form.repeat === 'weekdays' ? [1, 2, 3, 4, 5] : [],
      channels: { push: form.push && Boolean(notifications?.pushConfigured && notifications.pushSubscribed), email: form.email && Boolean(notifications?.emailConfigured) },
    };
    const result = await run('reminder.save', payload, `${form.id ? 'Update' : 'Create'} reminder "${form.title.trim()}"`);
    if (result) setForm(null);
  };

  const edit = (r: LifeRecord<ReminderData>) => {
    const [date, time] = r.data.localDateTime.split('T');
    setForm({ id: r.id, version: r.version, title: r.data.title, date, time, timeZone: r.data.timeZone, repeat: r.data.repeat, weekDays: r.data.weekDays || [], push: r.data.channels?.push, email: r.data.channels?.email });
  };

  return (
    <div className="lf-page">
      <div className="lf-inner">
        <header className="lf-head">
          <span className="lf-eyebrow">Reminders</span>
          <h1>The exact moment, in the right time zone.</h1>
          <p>Reminders always appear here and in the banner when this app is open. Phone or email alerts are only sent when those channels are set up in Settings.</p>
        </header>
        <LoadNotice />
        <PendingTray filter={(a) => a.startsWith('reminder.')} />
        {notifications && !notifications.pushSubscribed && !notifications.emailConfigured && (
          <div className="lf-notice info"><span>No alert channel is active on this account yet, so reminders show in the app only.</span>
            <button type="button" className="lf-btn ghost small" onClick={() => { try { sessionStorage.setItem('settings-open-category', 'tailoring'); } catch { /* optional */ } window.dispatchEvent(new CustomEvent('open-settings')); window.dispatchEvent(new CustomEvent('settings-category', { detail: 'tailoring' })); }}>Set up alerts</button></div>
        )}
        {status === 'loading' && !snapshot ? <Skeleton rows={5} /> : (
          <div className="lf-split">
            <div className="lf-stack" style={{ order: 2 }}>
              {form ? (
                <form className="lf-card lf-stack" onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label={form.id ? 'Edit reminder' : 'New reminder'}>
                  <h2>{form.id ? 'Edit reminder' : 'New reminder'}</h2>
                  <label className="lf-field">What<input value={form.title} maxLength={160} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Pick up timber order" autoFocus /></label>
                  <div className="lf-grid2">
                    <label className="lf-field">Date<input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></label>
                    <label className="lf-field">Time<input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} required /></label>
                  </div>
                  <label className="lf-field">Time zone<select value={form.timeZone} onChange={(e) => setForm({ ...form, timeZone: e.target.value })}>{zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</select></label>
                  <label className="lf-field">Repeat<select value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value as Repeat })}>{REPEATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  {form.repeat === 'weekly' && (
                    <fieldset style={{ border: 0 }}>
                      <legend className="lf-field" style={{ marginBottom: 6 }}>Days</legend>
                      <div className="lf-day-row">{DAYS.map((d, i) => { const n = i + 1; const on = form.weekDays.includes(n); return <button key={d} type="button" aria-pressed={on} onClick={() => setForm({ ...form, weekDays: on ? form.weekDays.filter((x) => x !== n) : [...form.weekDays, n] })}>{d}</button>; })}</div>
                    </fieldset>
                  )}
                  <fieldset style={{ border: 0 }} className="lf-stack">
                    <legend className="lf-field">Also alert me by</legend>
                    <label className="lf-toggle-row"><input type="checkbox" checked={form.push} disabled={!notifications?.pushConfigured || !notifications.pushSubscribed} onChange={(e) => setForm({ ...form, push: e.target.checked })} />
                      Push to this device {!notifications?.pushConfigured ? '(not available on this server)' : !notifications.pushSubscribed ? '(turn on in Settings first)' : ''}</label>
                    <label className="lf-toggle-row"><input type="checkbox" checked={form.email} disabled={!notifications?.emailConfigured} onChange={(e) => setForm({ ...form, email: e.target.checked })} />
                      Email {!notifications?.emailConfigured ? '(email delivery is not set up)' : ''}</label>
                  </fieldset>
                  <div className={instant === null || weeklyInvalid ? 'lf-understood bad' : 'lf-understood'} aria-live="polite">
                    {instant === null ? 'That time does not exist in this zone, or the date is incomplete.' : (
                      <>Understood as <b>{formatDue(instant, form.timeZone)}</b>{form.timeZone !== deviceZone() ? <> (that is {formatDue(instant)} where you are now)</> : null}. {describeRepeat({ repeat: form.repeat, weekDays: form.weekDays })}.</>
                    )}
                  </div>
                  {error && <p className="lf-error" role="alert">{error}</p>}
                  <div className="lf-row-actions">
                    <button type="submit" className="lf-btn">{form.id ? 'Save changes' : 'Set reminder'}</button>
                    <button type="button" className="lf-btn ghost" onClick={() => { setForm(null); setError(''); }}>Cancel</button>
                  </div>
                </form>
              ) : (
                <button type="button" className="lf-btn" style={{ justifySelf: 'start' }} onClick={() => setForm(blankForm())}>New reminder</button>
              )}

              {due.length > 0 && (
                <section className="lf-card" aria-label="Due now">
                  <h2>Due now</h2>
                  {due.map((o) => (
                    <div key={o.id} className="lf-item">
                      <span className="lf-banner-dot" aria-hidden="true" style={{ justifySelf: 'center' }} />
                      <div className="lf-item-label"><span>{o.data.title}</span><small>{formatDue(o.data.dueAt, o.data.timeZone)}</small></div>
                      <div className="lf-row-actions">
                        <button type="button" className="lf-btn small" onClick={() => void run('reminder.done', { reminderId: o.data.reminderId, occurrenceId: o.id }, `Done: ${o.data.title}`)}>Done</button>
                        <button type="button" className="lf-btn ghost small" onClick={() => void run('reminder.snooze', { reminderId: o.data.reminderId, minutes: 10 }, `Snooze: ${o.data.title}`)}>Snooze 10 min</button>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              <section className="lf-card" aria-label="Upcoming reminders">
                <h2>Upcoming</h2>
                {active.length === 0 ? <div className="lf-empty"><strong>Nothing scheduled</strong><span>Set one here, or tell Bella "remind me Friday at 8 about library books".</span></div> : active.map((r) => (
                  <div key={r.id} className="lf-item">
                    <span aria-hidden="true" className="lf-chip">{r.data.repeat === 'once' ? '1x' : 'R'}</span>
                    <div className="lf-item-label">
                      <span>{r.data.title}</span>
                      <small>{r.data.nextAt ? formatDue(r.data.nextAt, r.data.timeZone) : 'No upcoming time'} · {describeRepeat(r.data)} · {r.data.timeZone.replace(/_/g, ' ')}
                        {r.data.channels?.push ? ' · push' : ''}{r.data.channels?.email ? ' · email' : ''}</small>
                    </div>
                    <div className="lf-row-actions">
                      <button type="button" className="lf-btn ghost small" onClick={() => edit(r)}>Edit</button>
                      <button type="button" className="lf-btn ghost small" onClick={() => void run('reminder.done', { reminderId: r.id }, `Done: ${r.data.title}`)}>Done</button>
                      <button type="button" className="lf-btn danger small" onClick={() => { if (window.confirm(`Cancel "${r.data.title}"?`)) void run('reminder.cancel', { reminderId: r.id }, `Cancel: ${r.data.title}`); }}>Cancel</button>
                    </div>
                  </div>
                ))}
              </section>

              {finished.length > 0 && (
                <details className="lf-card"><summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>Finished and cancelled ({finished.length})</summary>
                  {finished.map((r) => <div key={r.id} className="lf-item checked"><span /><div className="lf-item-label"><span>{r.data.title}</span><small>{r.data.status}</small></div></div>)}
                </details>
              )}
            </div>
            <aside className="lf-card" style={{ order: 1 }}>
              <h3>Today</h3>
              <p className="lf-muted">{active.filter((r) => r.data.nextAt && new Date(r.data.nextAt).toDateString() === new Date().toDateString()).length} later today · {due.length} due now</p>
              <h3 style={{ marginTop: 14 }}>Alert channels</h3>
              <p className="lf-muted">In app: checked while this app is open<br />Background: {notifications?.backgroundActive ? 'active' : 'not running'}<br />Push: {notifications?.pushConfigured ? (notifications.pushSubscribed ? 'subscribed on this account, delivery not verified' : 'configured, not turned on') : 'not configured'}<br />Email: {notifications?.emailConfigured ? 'configured' : 'not configured'}</p>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
