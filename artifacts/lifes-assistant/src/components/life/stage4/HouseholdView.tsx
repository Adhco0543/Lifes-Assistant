import { useMemo, useState } from 'react';
import '../life.css';
import './stage4.css';
import { useLife } from '../LifeContext';
import { LoadNotice, PendingTray, Skeleton, formatDue } from '../LifeShared';
import { newId, type LifeRecord, type ReminderData } from '../../../lib/lifeApi';
import { deviceZone, formatWhen, localNow, normalizeMealPlan, proposeMealPlan, type MealPlanData, type RoutineData, type RoutineRepeat, type RoutineRunData } from '../../../lib/stage4Api';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
type Tab = 'routines' | 'meals' | 'appointments';
type RoutineForm = { id?: string; version?: string; title: string; timeZone: string; localDateTime: string; repeat: RoutineRepeat; weekDays: number[]; items: Array<{ id: string; label: string; checked: boolean }> };

function mondayOf(d = new Date()) {
  const x = new Date(d); const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}
const blankPlan = (): MealPlanData => ({ weekStart: mondayOf(), days: DAYS.map((d) => ({ day: d, meal: '', servings: 2, ingredients: [] })) });

export default function HouseholdView({ initialTab = 'routines' }: { initialTab?: Tab }) {
  const { snapshot, status, run } = useLife();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [routineForm, setRoutineForm] = useState<RoutineForm | null>(null);
  const [plan, setPlan] = useState<{ id?: string; version?: string; data: MealPlanData } | null>(null);
  const [mealAsk, setMealAsk] = useState('');
  const [mealBusy, setMealBusy] = useState(false);
  const [mealError, setMealError] = useState('');
  const [mealSource, setMealSource] = useState<'ai' | 'preset' | null>(null);
  const [msg, setMsg] = useState('');

  const routines = useMemo(() => ((snapshot?.records.routine || []) as LifeRecord<RoutineData>[]).filter((r) => r.data.status === 'active').sort((a, b) => (a.data.nextAt ?? Infinity) - (b.data.nextAt ?? Infinity)), [snapshot]);
  const runs = useMemo(() => ((snapshot?.records.routine_run || []) as LifeRecord<RoutineRunData>[]).slice().sort((a, b) => b.data.endedAt - a.data.endedAt).slice(0, 8), [snapshot]);
  const plans = useMemo(() => ((snapshot?.records.meal_plan || []) as LifeRecord<MealPlanData>[]).slice().sort((a, b) => b.data.weekStart.localeCompare(a.data.weekStart)), [snapshot]);
  const appointments = useMemo(() => ((snapshot?.records.reminder || []) as LifeRecord<ReminderData>[]).filter((r) => r.data.status === 'active' && r.data.nextAt).sort((a, b) => (a.data.nextAt || 0) - (b.data.nextAt || 0)).slice(0, 30), [snapshot]);

  const saveRoutine = async () => {
    if (!routineForm || !routineForm.title.trim()) return;
    const f = routineForm;
    const ok = await run('routine.save', { ...(f.id ? { id: f.id, version: f.version } : {}), title: f.title.trim(), timeZone: f.timeZone, localDateTime: f.localDateTime, repeat: f.repeat, weekDays: f.repeat === 'weekly' ? f.weekDays : [], items: f.items.filter((i) => i.label.trim()).map((i) => ({ id: i.id, label: i.label.trim(), checked: Boolean(i.checked) })) }, `Save routine "${f.title.trim()}"`);
    if (ok) setRoutineForm(null);
  };

  const askMeals = async () => {
    setMealBusy(true); setMealError('');
    try { const r = await proposeMealPlan(mealAsk.trim() || 'Simple, varied weeknight dinners.', deviceZone()); setPlan({ data: { ...r.proposal, weekStart: r.proposal.weekStart || mondayOf() } }); setMealSource(r.source); }
    catch (e) { setMealError(e instanceof Error ? e.message : 'No meal plan came back. Nothing was saved.'); }
    setMealBusy(false);
  };

  const savePlan = async () => {
    if (!plan) return;
    const data = normalizeMealPlan(plan.data);
    const ok = await run('meal.save', { ...(plan.id ? { id: plan.id, version: plan.version } : {}), ...data }, `Save meal plan for week of ${data.weekStart}`);
    if (ok) { setPlan(null); setMealSource(null); }
  };

  if (!snapshot && status !== 'error') return <div className="lf-page"><div className="lf-inner"><Skeleton rows={6} /></div></div>;

  return (
    <div className="lf-page">
      <div className="lf-inner">
        <header className="lf-head">
          <span className="lf-eyebrow">Household</span>
          <h1>The repeating parts of home, in one place.</h1>
          <p>Checklists that reset on a schedule, a week of meals that turns into a grocery list, and your dated appointments.</p>
        </header>
        <LoadNotice />
        <PendingTray filter={(a) => a.startsWith('routine.') || a.startsWith('meal.')} />

        <div className="s4-tabs" role="tablist" aria-label="Household sections">
          {([['routines', 'Routines'], ['meals', 'Meal plan'], ['appointments', 'Appointments']] as Array<[Tab, string]>).map(([t, l]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} data-testid={`tab-${t}`}>{l}</button>
          ))}
        </div>

        {tab === 'routines' && (
          <div className="lf-stack">
            {routineForm ? (
              <div className="lf-card lf-stack" aria-label="Routine editor">
                <label className="lf-field">Routine name<input value={routineForm.title} onChange={(e) => setRoutineForm({ ...routineForm, title: e.target.value })} placeholder="School morning" data-testid="input-routine-title" /></label>
                <div className="lf-grid2">
                  <label className="lf-field">Starts<input type="datetime-local" value={routineForm.localDateTime} onChange={(e) => setRoutineForm({ ...routineForm, localDateTime: e.target.value })} /></label>
                  <label className="lf-field">Repeats<select value={routineForm.repeat} onChange={(e) => setRoutineForm({ ...routineForm, repeat: e.target.value as RoutineRepeat })}><option value="daily">Every day</option><option value="weekdays">Weekdays</option><option value="weekly">Chosen days</option></select></label>
                </div>
                {routineForm.repeat === 'weekly' && (
                  <div className="lf-day-row" role="group" aria-label="Days">{DAYS.map((d, i) => { const on = routineForm.weekDays.includes(i + 1); return <button key={d} type="button" aria-pressed={on} onClick={() => setRoutineForm({ ...routineForm, weekDays: on ? routineForm.weekDays.filter((x) => x !== i + 1) : [...routineForm.weekDays, i + 1].sort() })}>{d}</button>; })}</div>
                )}
                <p className="lf-muted">Time zone: {routineForm.timeZone}. The checklist resets at each start time; anything left unticked is noted as missed.</p>
                <span className="lf-eyebrow">Steps</span>
                {routineForm.items.map((it, idx) => (
                  <div key={it.id} className="lf-quickadd" style={{ margin: 0 }}>
                    <input className="lf-input" aria-label={`Step ${idx + 1}`} value={it.label} onChange={(e) => setRoutineForm({ ...routineForm, items: routineForm.items.map((x, i) => i === idx ? { ...x, label: e.target.value } : x) })} />
                    <button type="button" className="lf-btn danger small" aria-label={`Remove step ${idx + 1}`} onClick={() => setRoutineForm({ ...routineForm, items: routineForm.items.filter((_, i) => i !== idx) })}>Remove</button>
                  </div>
                ))}
                <div className="lf-row-actions">
                  <button type="button" className="lf-btn ghost" onClick={() => setRoutineForm({ ...routineForm, items: [...routineForm.items, { id: newId('step'), label: '', checked: false }] })}>Add step</button>
                  <button type="button" className="lf-btn" disabled={!routineForm.title.trim() || (routineForm.repeat === 'weekly' && !routineForm.weekDays.length)} onClick={() => void saveRoutine()} data-testid="button-save-routine">Save routine</button>
                  <button type="button" className="lf-btn ghost" onClick={() => setRoutineForm(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <button type="button" className="lf-btn" style={{ justifySelf: 'start' }} onClick={() => setRoutineForm({ title: '', timeZone: deviceZone(), localDateTime: localNow(), repeat: 'daily', weekDays: [], items: [{ id: newId('step'), label: '', checked: false }] })} data-testid="button-new-routine">New routine</button>
            )}

            {!routines.length && !routineForm && <div className="lf-empty"><strong>No routines yet.</strong><p className="lf-muted">Try a school morning, a closing-up checklist or a Sunday reset.</p></div>}

            {routines.map((r) => {
              const left = r.data.items.filter((i) => !i.checked).length;
              return (
                <div key={r.id} className="lf-card" data-testid={`card-routine-${r.id}`}>
                  <div className="lf-row-actions" style={{ justifyContent: 'space-between' }}>
                    <div><h3 style={{ margin: 0 }}>{r.data.title}</h3><small className="lf-muted">{r.data.repeat === 'weekly' ? (r.data.weekDays || []).map((d) => DAYS[d - 1]).join(', ') : r.data.repeat === 'weekdays' ? 'Weekdays' : 'Every day'}{r.data.nextAt ? ` · next reset ${formatDue(r.data.nextAt, r.data.timeZone)}` : ''} · {left} left</small></div>
                    <div className="lf-row-actions">
                      <button type="button" className="lf-btn ghost small" onClick={() => setRoutineForm({ id: r.id, version: r.version, title: r.data.title, timeZone: r.data.timeZone, localDateTime: r.data.localDateTime, repeat: r.data.repeat, weekDays: r.data.weekDays || [], items: r.data.items.map((i) => ({ ...i })) })}>Edit</button>
                      <button type="button" className="lf-btn danger small" onClick={() => { if (window.confirm(`Stop the "${r.data.title}" routine? Past runs are kept.`)) void run('routine.cancel', { routineId: r.id }, `Stop routine "${r.data.title}"`); }}>Stop</button>
                    </div>
                  </div>
                  {r.data.items.map((i) => (
                    <div key={i.id} className={i.checked ? 'lf-item done' : 'lf-item'}>
                      <button type="button" className={i.checked ? 'lf-check on' : 'lf-check'} aria-pressed={i.checked} aria-label={`${i.checked ? 'Untick' : 'Tick'} ${i.label}`} onClick={() => void run('routine.check', { routineId: r.id, itemId: i.id, checked: !i.checked, version: r.version }, `${i.checked ? 'Untick' : 'Tick'} "${i.label}"`)}>{i.checked ? '\u2713' : ''}</button>
                      <span className="lf-item-label">{i.label}</span><span />
                    </div>
                  ))}
                </div>
              );
            })}

            {runs.length > 0 && (
              <div className="lf-card"><h3>Recent resets</h3>
                {runs.map((x) => <div key={x.id} className="s4-row"><div><b>{x.data.title}</b><small>{x.data.missed.length ? `Missed: ${x.data.missed.join(', ')}` : 'Everything was ticked'}</small></div><small>{formatWhen(x.data.endedAt)}</small></div>)}
              </div>
            )}
          </div>
        )}

        {tab === 'meals' && (
          <div className="lf-stack">
            {!plan && (
              <div className="lf-card lf-stack">
                <label className="lf-field">What kind of week? <small>(optional)</small><input value={mealAsk} onChange={(e) => setMealAsk(e.target.value)} placeholder="Four people, one vegetarian, 30 minutes max" data-testid="input-meal-ask" /></label>
                <div className="lf-row-actions">
                  <button type="button" className="lf-btn" disabled={mealBusy} onClick={() => void askMeals()} data-testid="button-propose-meals">{mealBusy ? 'Planning…' : 'Suggest a week'}</button>
                  <button type="button" className="lf-btn ghost" onClick={() => setPlan({ data: blankPlan() })}>Start blank</button>
                </div>
                {mealError && <div className="lf-notice warn" role="alert"><span>{mealError}</span><button type="button" className="lf-btn ghost" onClick={() => void askMeals()}>Try again</button></div>}
                {mealBusy && <Skeleton rows={3} />}
              </div>
            )}

            {plan && (
              <div className="lf-card lf-stack" aria-label="Meal plan editor">
                <div className="lf-chip-row">{mealSource && <span className="lf-chip">{mealSource === 'ai' ? 'Suggested by AI' : 'Starter plan (AI unavailable)'}</span>}<span className="lf-chip amber">{plan.id ? 'Editing saved plan' : 'Not saved yet'}</span></div>
                <label className="lf-field">Week starting<input type="date" value={plan.data.weekStart} onChange={(e) => setPlan({ ...plan, data: { ...plan.data, weekStart: e.target.value } })} /></label>
                {plan.data.days.map((d, di) => {
                  const setDay = (patch: Partial<typeof d>) => setPlan({ ...plan, data: { ...plan.data, days: plan.data.days.map((x, i) => i === di ? { ...x, ...patch } : x) } });
                  return (
                    <details key={di} className="s4-inline-edit" open={di === 0}>
                      <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}><b>{d.day}</b>&nbsp;<span className="lf-muted">{d.meal || 'No meal yet'}</span></summary>
                      <div className="lf-grid2"><label className="lf-field">Meal<input value={d.meal} onChange={(e) => setDay({ meal: e.target.value })} /></label><label className="lf-field">Servings<input type="number" min={1} value={d.servings} onChange={(e) => setDay({ servings: Number(e.target.value) || 1 })} /></label></div>
                      <span className="lf-eyebrow">Ingredients</span>
                      {d.ingredients.map((g, gi) => {
                        const setG = (patch: Partial<typeof g>) => setDay({ ingredients: d.ingredients.map((x, i) => i === gi ? { ...x, ...patch } : x) });
                        return (
                          <div key={gi} className="s4-ing-row">
                            <input className="lf-input" aria-label="Ingredient" value={g.label} onChange={(e) => setG({ label: e.target.value })} />
                            <input className="lf-input" aria-label="Quantity" type="number" inputMode="decimal" value={g.quantity} onChange={(e) => setG({ quantity: Number(e.target.value) || 0 })} />
                            <input className="lf-input s4-hide-sm" aria-label="Unit" value={g.unit} onChange={(e) => setG({ unit: e.target.value })} />
                            <input className="lf-input s4-hide-sm" aria-label="Aisle" value={g.section} onChange={(e) => setG({ section: e.target.value })} placeholder="Aisle" />
                            <button type="button" className="lf-btn danger small" aria-label={`Remove ${g.label || 'ingredient'}`} onClick={() => setDay({ ingredients: d.ingredients.filter((_, i) => i !== gi) })}>x</button>
                          </div>
                        );
                      })}
                      <button type="button" className="lf-btn ghost small" onClick={() => setDay({ ingredients: [...d.ingredients, { label: '', quantity: 1, unit: '', section: '' }] })}>Add ingredient</button>
                    </details>
                  );
                })}
                <div className="lf-row-actions">
                  <button type="button" className="lf-btn" disabled={!plan.data.weekStart} onClick={() => void savePlan()} data-testid="button-save-meals">Save meal plan</button>
                  <button type="button" className="lf-btn ghost" onClick={() => { setPlan(null); setMealSource(null); }}>Discard</button>
                </div>
              </div>
            )}

            {!plans.length && !plan && <div className="lf-empty"><strong>No meal plans saved.</strong><p className="lf-muted">Plan a week, then turn it into a grocery list in one tap.</p></div>}
            {plans.map((p) => (
              <div key={p.id} className="lf-card">
                <div className="lf-row-actions" style={{ justifyContent: 'space-between' }}>
                  <h3 style={{ margin: 0 }}>Week of {p.data.weekStart}</h3>
                  <div className="lf-row-actions">
                    <button type="button" className="lf-btn ghost small" onClick={() => setPlan({ id: p.id, version: p.version, data: normalizeMealPlan(p.data) })}>Edit</button>
                    <button type="button" className="lf-btn small" onClick={async () => { const ok = await run('meal.groceries', { mealPlanId: p.id }, `Grocery list for week of ${p.data.weekStart}`); setMsg(ok ? 'Grocery list created. Open Lists to see it.' : 'Grocery list not created yet. See the retry panel.'); }} data-testid={`button-groceries-${p.id}`}>Make grocery list</button>
                  </div>
                </div>
                {p.data.days.map((d, i) => <div key={i} className="s4-row"><div><b>{d.day}</b><small>{d.meal || 'Nothing planned'}{d.meal ? ` · serves ${d.servings}` : ''}</small></div></div>)}
              </div>
            ))}
            {msg && <p className="lf-notice info" role="status" style={{ margin: 0 }}>{msg}</p>}
          </div>
        )}

        {tab === 'appointments' && (
          <div className="lf-stack">
            <div className="lf-row-actions"><button type="button" className="lf-btn" onClick={() => window.dispatchEvent(new CustomEvent('open-reminders'))}>Add or edit in Reminders</button></div>
            {!appointments.length && <div className="lf-empty"><strong>No dated reminders coming up.</strong><p className="lf-muted">Appointments are reminders with a date. Add one in Reminders and it appears here.</p></div>}
            {appointments.length > 0 && <div className="lf-card">{appointments.map((a) => <div key={a.id} className="s4-row"><div><b>{a.data.title}</b><small>{a.data.repeat === 'once' ? 'One time' : `Repeats ${a.data.repeat}`}</small></div><small>{formatDue(a.data.nextAt as number, a.data.timeZone)}</small></div>)}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
