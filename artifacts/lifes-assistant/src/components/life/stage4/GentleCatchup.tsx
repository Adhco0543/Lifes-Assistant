import '../life.css';
import './stage4.css';
import { useOptionalLife } from '../LifeContext';
import { Skeleton, formatDue } from '../LifeShared';
import { useOwnTasks, taskOverdue } from './useOwnTasks';
import type { LifeRecord, OccurrenceData, ReminderData } from '../../../lib/lifeApi';
import type { RoutineRunData } from '../../../lib/stage4Api';

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Gentle catch-up: missed routine steps (7 days) and overdue own tasks/reminders. Never claims all-clear unless every source loaded. */
export default function GentleCatchup() {
  const life = useOptionalLife();
  const { tasks, state: taskState, reload: reloadTasks } = useOwnTasks();
  if (!life) return null;
  const { snapshot, status, reload } = life;
  const now = Date.now();
  const missed = ((snapshot?.records.routine_run || []) as LifeRecord<RoutineRunData>[]).filter((r) => r.data.endedAt >= now - WEEK && r.data.missed.length);
  const dueOcc = ((snapshot?.records.reminder_occurrence || []) as LifeRecord<OccurrenceData>[]).filter((o) => o.data.status === 'due');
  const lateReminders = ((snapshot?.records.reminder || []) as LifeRecord<ReminderData>[]).filter((r) => r.data.status === 'active' && r.data.nextAt && r.data.nextAt < now);
  const lateTasks = tasks.filter((t) => taskOverdue(t, now));
  const allLoaded = Boolean(snapshot) && status !== 'error' && taskState === 'ready';
  const nothing = !missed.length && !dueOcc.length && !lateReminders.length && !lateTasks.length;

  return (
    <section className="lf-card lf-stack" aria-label="Gentle catch-up" style={{ marginBottom: 10 }}>
      <span className="lf-eyebrow">Gentle catch-up</span>
      {(!snapshot && status === 'loading') || taskState === 'loading' ? <Skeleton rows={2} /> : null}
      {(status === 'error' || taskState === 'error') && (
        <div className="lf-notice warn" role="alert"><span>Some saved items could not load, so this catch-up may be incomplete.</span><button type="button" className="lf-btn ghost" onClick={() => { void reload(); void reloadTasks(); }}>Retry</button></div>
      )}
      {allLoaded && nothing && <p className="lf-muted">No overdue tasks, due reminders or missed routine steps in your saved records from the past week.</p>}
      {!nothing && <p className="lf-muted">No pressure. Here is what slipped, so you can pick one thing.</p>}
      {dueOcc.map((o) => <div key={o.id} className="s4-row"><div><b>{o.data.title}</b><small>Reminder due {formatDue(o.data.dueAt, o.data.timeZone)}</small></div></div>)}
      {lateReminders.map((r) => <div key={r.id} className="s4-row"><div><b>{r.data.title}</b><small>Reminder time passed {formatDue(r.data.nextAt as number, r.data.timeZone)}</small></div></div>)}
      {lateTasks.slice(0, 8).map((t) => <div key={t.id} className="s4-row"><div><b>{t.title}</b><small>Task was due {t.dueDate.replace('T', ' ')}</small></div></div>)}
      {missed.slice(0, 6).map((r) => <div key={r.id} className="s4-row"><div><b>{r.data.title}</b><small>Missed: {r.data.missed.join(', ')}</small></div></div>)}
    </section>
  );
}
