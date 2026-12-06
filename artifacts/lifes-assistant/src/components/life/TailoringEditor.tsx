import { useState } from 'react';
import './life.css';
import HoldToTalk from '../HoldToTalk';
import { FieldEditor, validateFields } from './TrackersView';
import { cleanField, proposeTailoring, ROLE_EXAMPLES, TOOL_IDS, TOOL_LABELS, newId, type ListCategory, type Setup } from '../../lib/lifeApi';

type Props = {
  mode: Setup['mode'];
  initial?: Setup | null;
  confirmLabel: string;
  onConfirm: (setup: Setup) => Promise<boolean> | boolean;
  onCancel?: () => void;
};

export function validateSetup(s: Setup): string {
  if (!s.roleSummary.trim()) return 'Add a short summary of your role.';
  const prompts = s.examplePrompts.filter((p) => p.trim());
  if (prompts.length < 4 || prompts.length > 6) return 'Keep between 4 and 6 example prompts.';
  if (s.starterLists.some((l) => !l.title.trim())) return 'Every starter list needs a name.';
  for (const t of s.starterTrackers) {
    if (!t.title.trim()) return 'Every starter tracker needs a name.';
    const err = validateFields(t.fields);
    if (err) return `${t.title}: ${err}`;
  }
  if (!s.toolOrder.filter((id) => !s.hiddenTools.includes(id)).length) return 'Keep at least one tool visible.';
  return '';
}

export default function TailoringEditor({ mode, initial, confirmLabel, onConfirm, onCancel }: Props) {
  const [phase, setPhase] = useState<'role' | 'review'>(initial ? 'review' : 'role');
  const [role, setRole] = useState(initial?.roleText || '');
  const [setup, setSetup] = useState<Setup | null>(initial ? JSON.parse(JSON.stringify(initial)) : null);
  const [source, setSource] = useState<'ai' | 'preset' | 'saved'>(initial ? 'saved' : 'preset');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);

  const propose = async () => {
    if (!role.trim()) { setError('Describe your day in a sentence or pick an example.'); return; }
    setLoading(true); setError('');
    const result = await proposeTailoring(role.trim(), mode);
    setSetup(result.proposal); setSource(result.source); setPhase('review'); setConfirmed(false); setLoading(false);
  };

  const patch = (p: Partial<Setup>) => { if (setup) { setSetup({ ...setup, ...p }); setConfirmed(false); } };

  const confirm = async () => {
    if (!setup) return;
    const clean = { ...setup, examplePrompts: setup.examplePrompts.map((p) => p.trim()).filter(Boolean), radarFocus: setup.radarFocus.map((r) => r.trim()).filter(Boolean), starterLists: setup.starterLists.map((l) => ({ title: l.title.trim(), category: l.category })), starterTrackers: setup.starterTrackers.map((t) => ({ title: t.title.trim(), fields: t.fields.map(cleanField), watchOpen: Boolean(t.watchOpen), ...(t.dueField ? { dueField: t.dueField } : {}) })) };
    const err = validateSetup(clean);
    if (err) { setError(err); return; }
    setError(''); setSaving(true);
    const ok = await onConfirm(clean);
    setSaving(false);
    if (!ok) setError('This setup was not saved. Your edits are still here.');
  };

  if (phase === 'role' || !setup) {
    return (
      <div className="lf-stack">
        <label className="lf-field">What does a normal day look like for you?
          <small>Optional. A sentence is plenty. Bella suggests a setup; nothing is saved until you review it.</small>
          <textarea value={role} maxLength={1200} onChange={(e) => setRole(e.target.value)} placeholder="I run a small carpentry business and also look after two kids." />
        </label>
        <div>
          <span className="lf-field" style={{ marginBottom: 6 }}>Or start from an example</span>
          <div className="lf-chip-row">{ROLE_EXAMPLES.map((ex) => (
            <button key={ex.id} type="button" className="lf-btn ghost small" aria-pressed={role === ex.text} onClick={() => setRole(ex.text)}>{ex.label}</button>
          ))}</div>
        </div>
        <HoldToTalk onUseTranscript={(text) => setRole((current) => (current ? current + ' ' : '') + text)} />
        {error && <p className="lf-error" role="alert">{error}</p>}
        <div className="lf-row-actions">
          <button type="button" className="lf-btn" onClick={() => void propose()} disabled={loading}>{loading ? 'Thinking…' : 'Suggest a setup'}</button>
          {onCancel && <button type="button" className="lf-btn ghost" onClick={onCancel}>Not now</button>}
        </div>
      </div>
    );
  }

  const move = (id: string, delta: number) => {
    const order = [...setup.toolOrder];
    const i = order.indexOf(id); const j = i + delta;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    patch({ toolOrder: order });
  };
  const missingTools = TOOL_IDS.filter((id) => !setup.toolOrder.includes(id));

  return (
    <div className="lf-stack">
      <div className="lf-notice info">
        <span>{source === 'ai' ? 'Bella drafted this from your description.' : source === 'saved' ? 'This is your current setup.' : 'Built from a ready-made preset. Edit anything.'} Nothing changes until you confirm below.</span>
        <button type="button" className="lf-btn ghost small" onClick={() => setPhase('role')}>Change description</button>
      </div>
      <label className="lf-field">Role summary<input value={setup.roleSummary} maxLength={160} onChange={(e) => patch({ roleSummary: e.target.value })} /></label>
      <div className="lf-grid2">
        <label className="lf-field">Answer style<select value={setup.tone} onChange={(e) => patch({ tone: e.target.value as Setup['tone'] })}><option value="concise">Short and direct</option><option value="balanced">Balanced</option><option value="detailed">Step by step</option></select></label>
        <label className="lf-field">Home prompt hint<input value={setup.placeholderText} maxLength={120} onChange={(e) => patch({ placeholderText: e.target.value })} /></label>
      </div>

      <fieldset className="lf-card" style={{ background: '#222' }}>
        <legend className="lf-field" style={{ padding: '0 6px' }}>Home tools, in order</legend>
        <div className="lf-order">
          {setup.toolOrder.map((id, i) => {
            const hidden = setup.hiddenTools.includes(id);
            return (
              <div key={id} className={hidden ? 'lf-order-row hidden-tool' : 'lf-order-row'}>
                <span>{i + 1}. {TOOL_LABELS[id] || id}{hidden ? ' (hidden)' : ''}</span>
                <div className="lf-row-actions">
                  <button type="button" className="lf-btn ghost small" disabled={i === 0} onClick={() => move(id, -1)} aria-label={`Move ${TOOL_LABELS[id]} up`}>Up</button>
                  <button type="button" className="lf-btn ghost small" disabled={i === setup.toolOrder.length - 1} onClick={() => move(id, 1)} aria-label={`Move ${TOOL_LABELS[id]} down`}>Down</button>
                  <button type="button" className="lf-btn ghost small" aria-pressed={hidden} onClick={() => patch({ hiddenTools: hidden ? setup.hiddenTools.filter((h) => h !== id) : [...setup.hiddenTools, id] })}>{hidden ? 'Show' : 'Hide'}</button>
                </div>
              </div>
            );
          })}
        </div>
        {missingTools.length > 0 && <div className="lf-chip-row" style={{ marginTop: 8 }}>{missingTools.map((id) => <button key={id} type="button" className="lf-btn ghost small" onClick={() => patch({ toolOrder: [...setup.toolOrder, id] })}>Add {TOOL_LABELS[id]}</button>)}</div>}
      </fieldset>

      <fieldset className="lf-card" style={{ background: '#222' }}>
        <legend className="lf-field" style={{ padding: '0 6px' }}>Example prompts (4 to 6)</legend>
        <div className="lf-stack">
          {setup.examplePrompts.map((p, i) => (
            <div key={i} className="lf-quickadd" style={{ margin: 0 }}>
              <input className="lf-input" value={p} maxLength={160} aria-label={`Example prompt ${i + 1}`} onChange={(e) => patch({ examplePrompts: setup.examplePrompts.map((x, j) => j === i ? e.target.value : x) })} />
              <button type="button" className="lf-btn danger small" disabled={setup.examplePrompts.length <= 4} onClick={() => patch({ examplePrompts: setup.examplePrompts.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          <button type="button" className="lf-btn ghost" disabled={setup.examplePrompts.length >= 6} onClick={() => patch({ examplePrompts: [...setup.examplePrompts, ''] })}>Add prompt</button>
        </div>
      </fieldset>

      <fieldset className="lf-card" style={{ background: '#222' }}>
        <legend className="lf-field" style={{ padding: '0 6px' }}>Starter lists</legend>
        <div className="lf-stack">
          {setup.starterLists.length === 0 && <p className="lf-muted">None. That is fine.</p>}
          {setup.starterLists.map((l, i) => (
            <div key={i} className="lf-grid3" style={{ alignItems: 'end' }}>
              <label className="lf-field">Name<input value={l.title} onChange={(e) => patch({ starterLists: setup.starterLists.map((x, j) => j === i ? { ...x, title: e.target.value } : x) })} /></label>
              <label className="lf-field">Kind<select value={l.category} onChange={(e) => patch({ starterLists: setup.starterLists.map((x, j) => j === i ? { ...x, category: e.target.value as ListCategory } : x) })}><option value="grocery">Groceries</option><option value="shopping">Shopping</option><option value="materials">Materials</option><option value="other">Other</option></select></label>
              <button type="button" className="lf-btn danger small" onClick={() => patch({ starterLists: setup.starterLists.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          <button type="button" className="lf-btn ghost" disabled={setup.starterLists.length >= 6} onClick={() => patch({ starterLists: [...setup.starterLists, { title: '', category: 'other' }] })}>Add starter list</button>
        </div>
      </fieldset>

      <fieldset className="lf-card" style={{ background: '#222' }}>
        <legend className="lf-field" style={{ padding: '0 6px' }}>Starter trackers</legend>
        <div className="lf-stack">
          {setup.starterTrackers.length === 0 && <p className="lf-muted">None.</p>}
          {setup.starterTrackers.map((t, i) => (
            <details key={i} className="lf-card" style={{ padding: 10 }}>
              <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>{t.title || 'Untitled tracker'} · {t.fields.length} fields</summary>
              <div className="lf-stack" style={{ marginTop: 8 }}>
                <label className="lf-field">Name<input value={t.title} onChange={(e) => patch({ starterTrackers: setup.starterTrackers.map((x, j) => j === i ? { ...x, title: e.target.value } : x) })} /></label>
                <FieldEditor fields={t.fields} onChange={(fields) => patch({ starterTrackers: setup.starterTrackers.map((x, j) => j === i ? { ...x, fields, dueField: fields.some((f) => f.id === x.dueField) ? x.dueField : undefined } : x) })} />
                <label className="lf-toggle-row"><input type="checkbox" checked={t.watchOpen} onChange={(e) => patch({ starterTrackers: setup.starterTrackers.map((x, j) => j === i ? { ...x, watchOpen: e.target.checked } : x) })} /> Watch open entries</label>
                <button type="button" className="lf-btn danger small" onClick={() => patch({ starterTrackers: setup.starterTrackers.filter((_, j) => j !== i) })}>Remove tracker</button>
              </div>
            </details>
          ))}
          <button type="button" className="lf-btn ghost" disabled={setup.starterTrackers.length >= 4} onClick={() => patch({ starterTrackers: [...setup.starterTrackers, { title: '', fields: [{ id: newId('f'), label: 'Name', type: 'text', required: true }], watchOpen: true }] })}>Add starter tracker</button>
        </div>
      </fieldset>

      <label className="lf-field">What Life Radar should watch for<small>Separate with commas.</small>
        <input value={setup.radarFocus.join(', ')} onChange={(e) => patch({ radarFocus: e.target.value.split(',').map((x) => x.trimStart()).slice(0, 8) })} />
      </label>

      <label className="lf-toggle-row"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        I reviewed this. Create {setup.starterLists.filter((l) => l.title.trim()).length} list(s) and {setup.starterTrackers.length} tracker(s) and use this setup.</label>
      {error && <p className="lf-error" role="alert">{error}</p>}
      <div className="lf-row-actions">
        <button type="button" className="lf-btn" disabled={!confirmed || saving} onClick={() => void confirm()}>{saving ? 'Saving…' : confirmLabel}</button>
        {onCancel && <button type="button" className="lf-btn ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  );
}
