import { useCallback, useEffect, useMemo, useState } from 'react';
import '../life.css';
import './stage4.css';
import { useLife } from '../LifeContext';
import { PendingTray, Skeleton } from '../LifeShared';
import HoldToTalk from '../../HoldToTalk';
import { firebaseBackend } from '../../../lib/backend';
import type { LifeRecord } from '../../../lib/lifeApi';
import { formatWhen, lookUp, type ProjectData, type ResearchDomain, type ResearchResult } from '../../../lib/stage4Api';

const DOMAINS: Array<[ResearchDomain, string]> = [['general', 'General'], ['legal', 'Legal or rules'], ['medical', 'Health'], ['tax', 'Tax'], ['safety', 'Safety'], ['product', 'Product or recall']];
const NEEDS_PLACE: ResearchDomain[] = ['legal', 'tax', 'medical', 'safety'];

type SavedNote = { id: string; title: string; question: string; domain: ResearchDomain; jurisdiction: string; checkedAt: number | string; updatedAt: number };

export default function ResearchView() {
  const { snapshot, run } = useLife();
  const [question, setQuestion] = useState(() => { try { const v = sessionStorage.getItem('research-prefill') || ''; sessionStorage.removeItem('research-prefill'); return v; } catch { return ''; } });
  const [domain, setDomain] = useState<ResearchDomain>('general');
  const [jurisdiction, setJurisdiction] = useState('');
  const [askPlace, setAskPlace] = useState(false);
  const [result, setResult] = useState<ResearchResult | null>(null);
  const [previousNoteId, setPreviousNoteId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [projectId, setProjectId] = useState('');
  const [saveMsg, setSaveMsg] = useState('');
  const [notes, setNotes] = useState<SavedNote[]>([]);
  const [notesState, setNotesState] = useState<'loading' | 'ready' | 'error'>('loading');

  const projects = useMemo(() => ((snapshot?.records.project || []) as LifeRecord<ProjectData>[]).filter((p) => p.data.status !== 'closed'), [snapshot]);

  const loadNotes = useCallback(async () => {
    try {
      const records = await firebaseBackend.getRecentBusinessRecords(200);
      setNotes(records.filter((r) => r.kind === 'note').map((r) => {
        const d = (r.data || {}) as Record<string, any>;
        const res = (d.research && typeof d.research === 'object' ? d.research : d) as Record<string, any>;
        if (!res.researchId && !d.research) return null;
        return { id: String(r.id), title: String(d.title || res.question || 'Saved lookup'), question: String(res.question || d.title || ''), domain: (res.domain || 'general') as ResearchDomain, jurisdiction: String(res.jurisdiction || ''), checkedAt: res.checkedAt ?? '', updatedAt: Number(r.updatedAt || 0) };
      }).filter((n): n is SavedNote => Boolean(n)).sort((a, b) => b.updatedAt - a.updatedAt));
      setNotesState('ready');
    } catch { setNotesState('error'); }
  }, []);
  useEffect(() => {
    void loadNotes();
    const onChange = () => { void loadNotes(); };
    window.addEventListener('life-workspace-changed', onChange);
    return () => window.removeEventListener('life-workspace-changed', onChange);
  }, [loadNotes]);

  const search = async (opts?: { note?: SavedNote }) => {
    const q = opts?.note ? opts.note.question : question.trim();
    const d = opts?.note ? opts.note.domain : domain;
    const j = opts?.note ? opts.note.jurisdiction : jurisdiction.trim();
    if (!q) { setError('Type or say a question first.'); return; }
    if (NEEDS_PLACE.includes(d) && !j) { setAskPlace(true); setError(''); return; }
    setBusy(true); setError(''); setSaveMsg(''); setAskPlace(false);
    if (opts?.note) { setQuestion(q); setDomain(d); setJurisdiction(j); setPreviousNoteId(opts.note.id); } else setPreviousNoteId(undefined);
    try {
      const r = await lookUp({ question: q, domain: d, jurisdiction: j, previousNoteId: opts?.note?.id });
      if (r.needsJurisdiction && !r.findings.length) { setAskPlace(true); setResult(null); }
      else setResult(r);
    } catch (e) { setError(e instanceof Error ? e.message : 'The lookup did not complete. Nothing was saved.'); }
    setBusy(false);
  };

  const save = async () => {
    if (!result?.researchId) return;
    const ok = await run('research.save', { researchId: result.researchId, ...(projectId ? { projectId } : {}) }, `Save lookup "${result.question.slice(0, 60)}"`);
    setSaveMsg(ok ? 'Saved as a note. You can recheck it later.' : 'Not saved yet. See the retry panel above.');
  };

  return (
    <div className="lf-page">
      <div className="lf-inner">
        <header className="lf-head">
          <span className="lf-eyebrow">Look it up</span>
          <h1>Ask once. See exactly where each answer came from.</h1>
          <p>Bella shows only quoted passages it retrieved from sources, with each source's own date kept separate from when it was checked. Anything it could not confirm is listed as unconfirmed.</p>
        </header>
        <PendingTray filter={(a) => a.startsWith('research.')} />

        <div className="lf-split s4-split">
          <aside className="lf-card" aria-label="Saved lookups">
            <h2>Saved lookups</h2>
            {notesState === 'loading' && <Skeleton rows={3} />}
            {notesState === 'error' && <div className="lf-notice warn" role="alert"><span>Saved lookups could not load.</span><button type="button" className="lf-btn ghost" onClick={() => void loadNotes()}>Retry</button></div>}
            {notesState === 'ready' && !notes.length && <p className="lf-muted">Nothing saved yet. Save a lookup to recheck it later.</p>}
            <div className="lf-nav-list s4-scroll">
              {notes.map((n) => (
                <button key={n.id} type="button" aria-current={previousNoteId === n.id} disabled={busy} onClick={() => void search({ note: n })} data-testid={`button-recheck-${n.id}`}>
                  <b>{n.title}</b><small>Recheck · last checked {formatWhen(n.checkedAt)}</small>
                </button>
              ))}
            </div>
          </aside>

          <section className="lf-stack" aria-live="polite">
            <div className="lf-card lf-stack s4-hero-input">
              <label className="lf-field">Question<textarea value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="How much notice does a landlord have to give before entering?" data-testid="input-research-question" /></label>
              <HoldToTalk onUseTranscript={(t) => setQuestion((c) => (c ? c + ' ' : '') + t)} />
              <div className="lf-grid2">
                <label className="lf-field">Topic<select value={domain} onChange={(e) => setDomain(e.target.value as ResearchDomain)} data-testid="select-research-domain">{DOMAINS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                <label className="lf-field">Where does this apply? <small>{NEEDS_PLACE.includes(domain) ? 'Required for this topic' : 'Optional'}</small><input value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)} placeholder="e.g. Ontario, Canada" data-testid="input-jurisdiction" /></label>
              </div>
              {askPlace && <div className="lf-notice warn" role="alert"><span>Rules differ by place. Tell Bella the state, province or country first, then look it up.</span></div>}
              <button type="button" className="lf-btn" disabled={busy || !question.trim()} onClick={() => void search()} data-testid="button-lookup">{busy ? 'Looking it up…' : 'Look it up'}</button>
              {error && <div className="lf-notice warn" role="alert"><span>{error}</span><button type="button" className="lf-btn ghost" onClick={() => void search()}>Try again</button></div>}
            </div>

            {busy && <Skeleton rows={4} />}

            {!busy && result && (
              <div className="lf-card lf-stack" aria-label="Lookup result">
                {result.notice && <div className="s4-notice-pro" role="note"><strong>Read this first</strong><p>{result.notice}</p></div>}
                {result.changed !== undefined && (
                  <div className={result.changed ? 'lf-notice warn' : 'lf-notice info'}>
                    <span>{result.changed ? 'At least one source reads differently from your saved copy. A changed page does not by itself mean a rule or law changed; check the source.' : 'The sources match your saved copy as far as Bella can tell.'}</span>
                  </div>
                )}
                <div className="s4-meta"><span>Checked {formatWhen(result.checkedAt)}</span>{result.jurisdiction && <span>Applies to: {result.jurisdiction}</span>}<span>{result.findings.length} source{result.findings.length === 1 ? '' : 's'}</span></div>
                {result.summary && <div><span className="lf-eyebrow">Summary of the quoted sources</span><p style={{ margin: '6px 0 0', lineHeight: 1.6, whiteSpace: 'pre-wrap' }} data-testid="text-research-summary">{result.summary}</p></div>}

                {result.findings.length === 0 && <div className="lf-empty"><strong>No sources could be matched.</strong><p className="lf-muted">Bella will not answer without a source. Try rewording or adding a place.</p></div>}
                {result.findings.map((f, i) => (
                  <article key={f.sourceId || i} className="s4-finding" data-testid={`card-finding-${i}`}>
                    <div className="lf-chip-row"><span className="lf-chip">{f.sourceType || 'Source'}</span><span className="lf-chip">{f.sourceDate ? `Source dated ${f.sourceDate}` : 'Source date not stated'}</span></div>
                    <b>{f.title || 'Untitled source'}</b>
                    {f.quote && <blockquote>{f.quote}</blockquote>}
                    {f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer nofollow">{f.url}</a> : <small className="lf-muted">No link available</small>}
                  </article>
                ))}

                {result.unconfirmed.length > 0 && (
                  <div className="lf-notice warn" style={{ display: 'grid' }}><b>Could not confirm</b><ul style={{ margin: '4px 0 0 18px' }}>{result.unconfirmed.map((u) => <li key={u}>{u}</li>)}</ul></div>
                )}

                {result.researchId && (
                  <div className="lf-grid2" style={{ alignItems: 'end' }}>
                    <label className="lf-field">Attach to <small>(optional)</small>
                      <select value={projectId} onChange={(e) => setProjectId(e.target.value)} data-testid="select-research-project"><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.data.name}</option>)}</select></label>
                    <button type="button" className="lf-btn" onClick={() => void save()} data-testid="button-save-research">Save as note</button>
                  </div>
                )}
                {saveMsg && <p className="lf-muted" role="status">{saveMsg}</p>}
              </div>
            )}

            {!busy && !result && !error && <div className="lf-empty"><strong>Answers come with receipts.</strong><p className="lf-muted">This is not legal, medical, tax or safety advice. It shows what sources say so you can decide or ask a professional.</p></div>}
          </section>
        </div>
      </div>
    </div>
  );
}
