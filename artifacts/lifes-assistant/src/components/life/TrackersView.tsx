import { useEffect, useMemo, useState } from 'react';
import { countUseOnDevice } from '../../lib/lifeUsage';
import './life.css';
import { useLife } from './LifeContext';
import { LoadNotice, PendingTray, Skeleton } from './LifeShared';
import { cleanField, newId, type FieldType, type LifeRecord, type TrackerData, type TrackerEntryData, type TrackerField, type TrackerProposal } from '../../lib/lifeApi';

const TYPES: Array<[FieldType, string]> = [['text', 'Text'], ['number', 'Number'], ['datetime', 'Date and time'], ['boolean', 'Yes / no'], ['choice', 'Choice']];
export const MAX_FIELDS = 8;

export function validateFields(fields: TrackerField[]): string {
  if (!fields.length) return 'Add at least one field.';
  if (fields.length > MAX_FIELDS) return `Use ${MAX_FIELDS} fields or fewer.`;
  const labels = new Set<string>();
  for (const field of fields) {
    if (!field.label.trim()) return 'Every field needs a name.';
    const key = field.label.trim().toLowerCase();
    if (labels.has(key)) return `Two fields are called "${field.label}".`;
    labels.add(key);
    if (field.type === 'choice' && (field.choices || []).filter(Boolean).length < 2) return `"${field.label}" needs at least two choices.`;
  }
  return '';
}

export function FieldEditor({ fields, onChange }: { fields: TrackerField[]; onChange: (fields: TrackerField[]) => void }) {
  const set = (index: number, patch: Partial<TrackerField>) => onChange(fields.map((f, i) => i === index ? { ...f, ...patch } : f));
  return (
    <div className="lf-stack">
      {fields.map((field, index) => (
        <div key={field.id} className="lf-card" style={{ padding: 12, background: '#222' }}>
          <div className="lf-grid2">
            <label className="lf-field">Field name<input value={field.label} maxLength={60} onChange={(e) => set(index, { label: e.target.value })} /></label>
            <label className="lf-field">Type<select value={field.type} onChange={(e) => set(index, { type: e.target.value as FieldType, choices: e.target.value === 'choice' ? field.choices || ['', ''] : undefined })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </div>
          {field.type === 'choice' && (
            <label className="lf-field" style={{ marginTop: 8 }}>Choices<small>Separate with commas.</small>
              <input value={(field.choices || []).join(', ')} onChange={(e) => set(index, { choices: e.target.value.split(',').map((c) => c.trim()) })} /></label>
          )}
          <div className="lf-row-actions" style={{ marginTop: 8, alignItems: 'center' }}>
            <label className="lf-toggle-row"><input type="checkbox" checked={Boolean(field.required)} onChange={(e) => set(index, { required: e.target.checked })} /> Required</label>
            <button type="button" className="lf-btn danger small" onClick={() => onChange(fields.filter((_, i) => i !== index))}>Remove field</button>
          </div>
        </div>
      ))}
      <button type="button" className="lf-btn ghost" disabled={fields.length >= MAX_FIELDS} onClick={() => onChange([...fields, { id: newId('f'), label: '', type: 'text' }])}>
        {fields.length >= MAX_FIELDS ? `Limit of ${MAX_FIELDS} fields reached` : 'Add field'}
      </button>
    </div>
  );
}

function displayValue(field: TrackerField, value: unknown) {
  if (value === undefined || value === null || value === '') return '';
  if (field.type === 'boolean') return value ? 'Yes' : 'No';
  if (field.type === 'datetime') { const d = new Date(String(value)); return isNaN(+d) ? String(value) : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); }
  return String(value);
}

export default function TrackersView() {
  const { snapshot, status, run } = useLife();
  const trackers = (snapshot?.records.tracker || []) as LifeRecord<TrackerData>[];
  const entries = (snapshot?.records.tracker_entry || []) as LifeRecord<TrackerEntryData>[];
  const [selected, setSelected] = useState('');
  const active = trackers.find((t) => t.id === selected) || trackers[0];
  const [def, setDef] = useState<null | { proposalId?: string; id?: string; version?: string; title: string; fields: TrackerField[]; watchOpen: boolean; dueField: string; review: boolean }>(null);
  const [defError, setDefError] = useState('');
  const { uid } = useLife();
  const hiddenKey = `life-hidden-tracker-proposals:${uid}`;
  const [accepted, setAccepted] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(hiddenKey) || '[]'); } catch { return []; } });
  useEffect(() => { try { localStorage.setItem(hiddenKey, JSON.stringify(accepted.slice(-200))); } catch { /* optional */ } }, [accepted, hiddenKey]);
  const proposals = (snapshot?.trackerProposals || []).filter((p) => !accepted.includes(p.id));
  const reviewProposal = (p: TrackerProposal) => {
    const fields = (p.data.fields || []).slice(0, MAX_FIELDS).map((f) => cleanField({ ...f, id: f.id || newId('f') }));
    setDef({ proposalId: p.id, title: String(p.data.title || ''), fields, watchOpen: Boolean(p.data.watchOpen), dueField: fields.some((f) => f.id === p.data.dueField && f.type === 'datetime') ? String(p.data.dueField) : '', review: false });
    setDefError('');
  };

  const startNew = () => { setDef({ title: '', fields: [{ id: newId('f'), label: 'Name', type: 'text', required: true }], watchOpen: true, dueField: '', review: false }); setDefError(''); };
  const review = () => {
    if (!def) return;
    const err = !def.title.trim() ? 'Give the tracker a name.' : validateFields(def.fields);
    setDefError(err);
    if (!err) setDef({ ...def, review: true });
  };
  const confirmSave = async () => {
    if (!def) return;
    const fields = def.fields.map(cleanField);
    const result = await run('tracker.save', { ...(def.id ? { id: def.id, version: def.version } : {}), title: def.title.trim(), fields, watchOpen: def.watchOpen, ...(def.dueField ? { dueField: def.dueField } : {}), confirmed: true }, `${def.id ? 'Update' : 'Create'} tracker "${def.title.trim()}"`);
    if (result) { if (def.proposalId) setAccepted((a) => [...a, def.proposalId as string]); setDef(null); if (result.record) setSelected(result.record.id); }
  };

  return (
    <div className="lf-page">
      <div className="lf-inner">
        <header className="lf-head">
          <span className="lf-eyebrow">Trackers</span>
          <h1>Small tables for the things you keep count of.</h1>
          <p>Callbacks, jobs, school forms, training hours. Up to {MAX_FIELDS} fields each. Bella can watch open entries and raise them on your radar.</p>
        </header>
        <LoadNotice />
        <PendingTray filter={(a) => a.startsWith('tracker.')} />
        {status === 'loading' && !snapshot ? <Skeleton rows={6} /> : (
          <div className="lf-split">
            <aside className="lf-card" aria-label="Your trackers">
              <div className="lf-row-actions" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h2 style={{ margin: 0 }}>Trackers</h2>
                <button type="button" className="lf-btn small" onClick={startNew}>New tracker</button>
              </div>
              {trackers.length === 0 ? <p className="lf-muted">None yet.</p> : (
                <div className="lf-nav-list">{trackers.map((t) => {
                  const open = entries.filter((e) => e.data.trackerId === t.id && !e.data.done).length;
                  return <button key={t.id} type="button" aria-current={active?.id === t.id} onClick={() => { setSelected(t.id); setDef(null); }}><span>{t.data.title}</span><small>{open} open · {t.data.fields.length} fields{t.data.watchOpen ? ' · watched' : ''}</small></button>;
                })}</div>
              )}
            </aside>
            <div>
              {proposals.length > 0 && !def && (
                <section className="lf-card" aria-label="Proposed trackers to review" style={{ borderColor: '#7a6440', marginBottom: 12 }}>
                  <h2>Review proposed trackers</h2>
                  <p className="lf-muted">Bella drafted these from your conversation. They are not trackers yet. Nothing is created until you review and confirm.</p>
                  {proposals.map((p) => (
                    <div key={p.id} className="lf-item">
                      <span className="lf-chip amber" aria-hidden="true">Draft</span>
                      <div className="lf-item-label"><span>{p.data.title || 'Untitled tracker'}</span><small>{(p.data.fields || []).length} field(s): {(p.data.fields || []).map((f) => f.label).join(', ')}</small></div>
                      <div className="lf-row-actions">
                        <button type="button" className="lf-btn small" onClick={() => reviewProposal(p)}>Review</button>
                        <button type="button" className="lf-btn ghost small" onClick={() => setAccepted((a) => [...a, p.id])}>Hide</button>
                      </div>
                    </div>
                  ))}
                </section>
              )}
              {def ? (
                <section className="lf-card lf-stack" aria-label={def.id ? 'Edit tracker' : 'New tracker'}>
                  <h2>{def.review ? 'Create this tracker?' : def.id ? 'Edit tracker' : def.proposalId ? 'Review proposed tracker' : 'New tracker'}</h2>
                  {def.proposalId && !def.review && <p className="lf-notice warn" style={{ margin: 0 }}>Proposed by Bella. Not created yet. Edit anything, then review and confirm.</p>}
                  {def.review ? (
                    <>
                      <p className="lf-muted"><b>{def.title}</b> with {def.fields.length} field{def.fields.length === 1 ? '' : 's'}: {def.fields.map((f) => `${f.label} (${TYPES.find(([v]) => v === f.type)?.[1]}${f.required ? ', required' : ''})`).join(', ')}.</p>
                      <p className="lf-muted">{def.watchOpen ? 'Bella will watch open entries' : 'Bella will not watch entries'}{def.dueField ? ` and use "${def.fields.find((f) => f.id === def.dueField)?.label}" as the due date` : ''}.</p>
                      <div className="lf-row-actions">
                        <button type="button" className="lf-btn" onClick={() => void confirmSave()}>Yes, {def.id ? 'save changes' : 'create tracker'}</button>
                        <button type="button" className="lf-btn ghost" onClick={() => setDef({ ...def, review: false })}>Back to editing</button>
                      </div>
                    </>
                  ) : (
                    <>
                      <label className="lf-field">Name<input value={def.title} maxLength={100} onChange={(e) => setDef({ ...def, title: e.target.value })} placeholder="Callbacks" /></label>
                      <FieldEditor fields={def.fields} onChange={(fields) => setDef({ ...def, fields, dueField: fields.some((f) => f.id === def.dueField) ? def.dueField : '' })} />
                      <label className="lf-toggle-row"><input type="checkbox" checked={def.watchOpen} onChange={(e) => setDef({ ...def, watchOpen: e.target.checked })} /> Watch open entries on Life Radar</label>
                      <label className="lf-field">Due date field<select value={def.dueField} onChange={(e) => setDef({ ...def, dueField: e.target.value })}><option value="">None</option>{def.fields.filter((f) => f.type === 'datetime').map((f) => <option key={f.id} value={f.id}>{f.label || 'Untitled'}</option>)}</select></label>
                      {defError && <p className="lf-error" role="alert">{defError}</p>}
                      <div className="lf-row-actions">
                        <button type="button" className="lf-btn" onClick={review}>Review</button>
                        <button type="button" className="lf-btn ghost" onClick={() => setDef(null)}>Cancel</button>
                      </div>
                    </>
                  )}
                </section>
              ) : active ? (
                <TrackerDetail key={active.id} tracker={active} entries={entries.filter((e) => e.data.trackerId === active.id)}
                  onEdit={() => setDef({ id: active.id, version: active.version, title: active.data.title, fields: active.data.fields.map((f) => ({ ...f })), watchOpen: active.data.watchOpen, dueField: active.data.dueField || '', review: false })} />
              ) : (
                <div className="lf-empty"><strong>No trackers yet</strong><span>Make one for anything you count, chase or log.</span><button type="button" className="lf-btn" onClick={startNew}>Create a tracker</button></div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TrackerDetail({ tracker, entries, onEdit }: { tracker: LifeRecord<TrackerData>; entries: LifeRecord<TrackerEntryData>[]; onEdit: () => void }) {
  const { run, uid } = useLife();
  useEffect(() => countUseOnDevice(uid, tracker.id), [uid, tracker.id]);
  const fields = tracker.data.fields;
  const [query, setQuery] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [entry, setEntry] = useState<null | { id?: string; version?: string; values: Record<string, any>; done: boolean }>(null);
  const [error, setError] = useState('');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => (showDone || !e.data.done) && (!q || Object.values(e.data.values || {}).some((v) => String(v).toLowerCase().includes(q))))
      .sort((a, b) => Number(a.data.done) - Number(b.data.done) || b.updatedAt - a.updatedAt);
  }, [entries, query, showDone]);

  const save = async () => {
    if (!entry) return;
    for (const f of fields) {
      const v = entry.values[f.id];
      if (f.required && (v === undefined || v === '' || v === null)) { setError(`"${f.label}" is required.`); return; }
      if (f.type === 'number' && v !== undefined && v !== '' && !Number.isFinite(Number(v))) { setError(`"${f.label}" must be a number.`); return; }
    }
    setError('');
    const values: Record<string, any> = {};
    fields.forEach((f) => { const v = entry.values[f.id]; if (v !== undefined && v !== '') values[f.id] = f.type === 'number' ? Number(v) : v; });
    const result = await run('tracker.entry.save', { ...(entry.id ? { id: entry.id, version: entry.version } : {}), trackerId: tracker.id, values, done: entry.done }, `${entry.id ? 'Update' : 'Add'} entry in ${tracker.data.title}`);
    if (result) setEntry(null);
  };

  return (
    <section className="lf-card">
      <div className="lf-row-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: '1.3rem' }}>{tracker.data.title}</h2>
        <div className="lf-row-actions">
          <button type="button" className="lf-btn ghost small" onClick={onEdit}>Edit fields</button>
          <button type="button" className="lf-btn small" onClick={() => { setEntry({ values: {}, done: false }); setError(''); }}>Add entry</button>
        </div>
      </div>
      {entry && (
        <form className="lf-stack" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="lf-grid2">
            {fields.map((f) => (
              <label key={f.id} className="lf-field">{f.label}{f.required ? ' *' : ''}
                {f.type === 'boolean' ? (
                  <select value={entry.values[f.id] === true ? 'yes' : entry.values[f.id] === false ? 'no' : ''} onChange={(e) => setEntry({ ...entry, values: { ...entry.values, [f.id]: e.target.value === '' ? '' : e.target.value === 'yes' } })}><option value="">Not set</option><option value="yes">Yes</option><option value="no">No</option></select>
                ) : f.type === 'choice' ? (
                  <select value={entry.values[f.id] ?? ''} onChange={(e) => setEntry({ ...entry, values: { ...entry.values, [f.id]: e.target.value } })}><option value="">Not set</option>{(f.choices || []).map((c) => <option key={c} value={c}>{c}</option>)}</select>
                ) : (
                  <input type={f.type === 'number' ? 'number' : f.type === 'datetime' ? 'datetime-local' : 'text'} step="any" value={entry.values[f.id] ?? ''} onChange={(e) => setEntry({ ...entry, values: { ...entry.values, [f.id]: e.target.value } })} />
                )}
              </label>
            ))}
          </div>
          <label className="lf-toggle-row"><input type="checkbox" checked={entry.done} onChange={(e) => setEntry({ ...entry, done: e.target.checked })} /> Done</label>
          {error && <p className="lf-error" role="alert">{error}</p>}
          <div className="lf-row-actions"><button type="submit" className="lf-btn">Save entry</button><button type="button" className="lf-btn ghost" onClick={() => setEntry(null)}>Cancel</button></div>
        </form>
      )}
      <div className="lf-quickadd">
        <input className="lf-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search entries" aria-label="Search entries" />
        <label className="lf-toggle-row"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done</label>
      </div>
      {visible.length === 0 ? <div className="lf-empty"><strong>{entries.length ? 'No matching entries' : 'No entries yet'}</strong><span>{entries.length ? 'Try another search or show done entries.' : 'Add the first one above.'}</span></div> : (
        <div className="lf-table-wrap">
          <table className="lf-table">
            <thead><tr><th scope="col">Done</th>{fields.map((f) => <th key={f.id} scope="col">{f.label}</th>)}<th scope="col"><span className="lf-muted">Actions</span></th></tr></thead>
            <tbody>{visible.map((e) => (
              <tr key={e.id} style={{ opacity: e.data.done ? .65 : 1 }}>
                <td><button type="button" role="checkbox" aria-checked={e.data.done} className="lf-check" aria-label={e.data.done ? 'Mark open' : 'Mark done'} onClick={() => void run('tracker.entry.done', { entryId: e.id, done: !e.data.done, version: e.version }, `${e.data.done ? 'Reopen' : 'Finish'} entry in ${tracker.data.title}`)}>{e.data.done ? '✓' : ''}</button></td>
                {fields.map((f) => <td key={f.id}>{displayValue(f, e.data.values?.[f.id])}</td>)}
                <td><button type="button" className="lf-btn ghost small" onClick={() => { setEntry({ id: e.id, version: e.version, values: { ...e.data.values }, done: e.data.done }); setError(''); }}>Edit</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
