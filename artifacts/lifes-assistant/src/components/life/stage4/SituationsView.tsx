import { useMemo, useState } from 'react';
import '../life.css';
import './stage4.css';
import { useLife } from '../LifeContext';
import { LoadNotice, PendingTray, Skeleton, formatDue } from '../LifeShared';
import HoldToTalk from '../../HoldToTalk';
import MailDraftReviewer from './MailDraftReviewer';
import { useOwnTasks, taskOverdue } from './useOwnTasks';
import type { LifeRecord, ListData, ReminderData } from '../../../lib/lifeApi';
import { deviceZone, proposeSituation, type EmailDraftData, type PlanItemKind, type ProjectData, type ProposalItem, type SituationProposal } from '../../../lib/stage4Api';

const KIND_LABEL: Record<PlanItemKind, string> = { task: 'Task', reminder: 'Reminder', list: 'List', draft: 'Email draft', research: 'Look up' };

type Draft = { proposalId: string; proposal: SituationProposal; source: 'ai' | 'preset'; selected: Set<string> };

function ProfessionalNotice({ text }: { text: string }) {
  if (!text) return null;
  return <div className="s4-notice-pro" role="note" data-testid="text-professional-notice"><strong>Before you rely on this</strong><p>{text}</p><p>Bella is not a lawyer, doctor, accountant or safety inspector. Check anything important with a qualified person.</p></div>;
}

function PlanItemEditor({ item, on, onToggle, onChange }: { item: ProposalItem; on: boolean; onToggle: () => void; onChange: (next: ProposalItem) => void }) {
  return (
    <div className="s4-plan-item" data-off={!on}>
      <button type="button" className={on ? 'lf-check on' : 'lf-check'} aria-pressed={on} aria-label={`${on ? 'Exclude' : 'Include'} ${item.title || 'item'}`} onClick={onToggle} data-testid={`toggle-plan-${item.id}`}>{on ? '\u2713' : ''}</button>
      <div className="lf-stack s4-plan-body">
        <span className={`s4-kind ${item.kind}`}>{KIND_LABEL[item.kind]}</span>
        <label className="lf-field">Title<input value={item.title} onChange={(e) => onChange({ ...item, title: e.target.value })} disabled={!on} /></label>
        {(item.kind === 'task' || item.kind === 'reminder') && (
          <label className="lf-field">When <small>(your local time; leave empty for no date)</small>
            <input type="datetime-local" value={item.localDateTime || ''} onChange={(e) => onChange({ ...item, localDateTime: e.target.value || null })} disabled={!on} /></label>
        )}
        {item.kind === 'list' && (
          <label className="lf-field">Items <small>(one per line)</small><textarea value={item.items.join('\n')} onChange={(e) => onChange({ ...item, items: e.target.value.split('\n') })} disabled={!on} /></label>
        )}
        {item.kind === 'draft' && (<>
          <div className="lf-grid2">
            <label className="lf-field">To<input value={item.to} onChange={(e) => onChange({ ...item, to: e.target.value.replace(/[\r\n]/g, '') })} disabled={!on} /></label>
            <label className="lf-field">Subject<input value={item.subject} onChange={(e) => onChange({ ...item, subject: e.target.value.replace(/[\r\n]/g, '') })} disabled={!on} /></label>
          </div>
          <label className="lf-field">Message <small>(saved as a draft only, never sent)</small><textarea value={item.body} onChange={(e) => onChange({ ...item, body: e.target.value })} disabled={!on} /></label>
        </>)}
        {item.kind === 'research' && (
          <label className="lf-field">Question to look up later<input value={item.query} onChange={(e) => onChange({ ...item, query: e.target.value })} disabled={!on} /></label>
        )}
      </div>
    </div>
  );
}

export default function SituationsView() {
  const { snapshot, status, run } = useLife();
  const { tasks, state: taskState } = useOwnTasks();
  const [text, setText] = useState('');
  const [answers, setAnswers] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  const situations = useMemo(() => ((snapshot?.records.project || []) as LifeRecord<ProjectData>[]).filter((p) => p.data.isSituation).sort((a, b) => b.updatedAt - a.updatedAt), [snapshot]);
  const open = situations.find((s) => s.id === openId) || null;

  const ask = async (withAnswers = false) => {
    if (!text.trim()) { setError('Tell Bella what came up first.'); return; }
    setBusy(true); setError('');
    try {
      const joined = withAnswers && draft ? draft.proposal.questions.map((q, i) => answers[i]?.trim() ? `${q} ${answers[i].trim()}` : '').filter(Boolean).join('\n') : '';
      const result = await proposeSituation(text.trim(), deviceZone(), joined || undefined);
      setDraft({ ...result, selected: new Set(result.proposal.items.map((i) => i.id)) });
      setAnswers([]); setConfirmed(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not make a plan. Nothing was created.'); }
    setBusy(false);
  };

  const accept = async () => {
    if (!draft || !confirmed) return;
    setBusy(true);
    const selectedIds = [...draft.selected];
    const result = await run('situation.accept', { proposalId: draft.proposalId, proposal: { ...draft.proposal, items: draft.proposal.items.map((i) => ({ ...i, items: i.items.map((x) => x.trim()).filter(Boolean) })) }, selectedIds, confirmed: true }, `Start "${draft.proposal.title || 'situation'}"`);
    setBusy(false);
    if (result) { setDraft(null); setText(''); setConfirmed(false); if (result.record?.id) setOpenId(result.record.id); }
  };

  const updateItem = (next: ProposalItem) => draft && setDraft({ ...draft, proposal: { ...draft.proposal, items: draft.proposal.items.map((i) => i.id === next.id ? next : i) } });
  const toggle = (id: string) => { if (!draft) return; const s = new Set(draft.selected); if (s.has(id)) s.delete(id); else s.add(id); setDraft({ ...draft, selected: s }); };

  // Join linked records for a situation.
  const join = (p: LifeRecord<ProjectData>) => {
    const now = Date.now();
    return (p.data.planItems || []).map((pi) => {
      let done = false; let overdue = false; let detail = ''; let known = true;
      if (pi.kind === 'task') {
        const t = tasks.find((x) => x.id === pi.recordId);
        if (!t) { known = taskState === 'ready' ? false : false; detail = taskState === 'error' ? 'Task status unavailable' : taskState === 'loading' ? 'Checking…' : 'Task not found'; }
        else { done = t.done; overdue = taskOverdue(t, now); detail = t.dueDate ? `Due ${t.dueDate.replace('T', ' ')}` : 'No date'; }
      } else if (pi.kind === 'reminder') {
        const r = (snapshot?.records.reminder || []).find((x) => x.id === pi.recordId) as LifeRecord<ReminderData> | undefined;
        if (!r) { known = false; detail = 'Reminder not found'; }
        else { done = r.data.status !== 'active'; overdue = !done && Boolean(r.data.nextAt && r.data.nextAt < now); detail = r.data.nextAt ? formatDue(r.data.nextAt, r.data.timeZone) : r.data.status; }
      } else if (pi.kind === 'list') {
        const l = (snapshot?.records.list || []).find((x) => x.id === pi.recordId) as LifeRecord<ListData> | undefined;
        if (!l) { known = false; detail = 'List not found'; }
        else { const left = l.data.items.filter((i) => !i.checked).length; done = l.data.items.length > 0 && left === 0; detail = `${left} of ${l.data.items.length} left`; }
      } else if (pi.kind === 'draft') {
        const d = (snapshot?.records.email_draft || []).find((x) => x.id === pi.recordId) as LifeRecord<EmailDraftData> | undefined;
        if (!d) { known = false; detail = 'Draft not found'; }
        else { done = d.data.status !== 'draft'; detail = d.data.status === 'draft' ? 'Draft, not sent' : d.data.status === 'handed_to_mail_app' ? 'Handed to your mail app' : 'You marked it sent'; }
      } else { detail = 'Saved as a question to look up'; }
      return { ...pi, done, overdue, detail, known };
    });
  };

  if (!snapshot && status !== 'error') return <div className="lf-page"><div className="lf-inner"><Skeleton rows={5} /></div></div>;

  return (
    <div className="lf-page">
      <div className="lf-inner">
        <header className="lf-head">
          <span className="lf-eyebrow">Something came up</span>
          <h1>Say what happened. Get a plan you can edit.</h1>
          <p>A flooded basement, a surprise inspection, a sick parent, a court letter. Bella turns it into tasks, reminders, lists and drafts. Nothing is created until you choose what to keep and confirm.</p>
        </header>
        <LoadNotice />
        <PendingTray filter={(a) => a.startsWith('situation.') || a.startsWith('email.')} />

        <div className="lf-split s4-split">
          <aside className="lf-card" aria-label="Your situations">
            <h2>Situations</h2>
            <div className="lf-nav-list s4-scroll">
              <button type="button" aria-current={!openId} onClick={() => setOpenId(null)} data-testid="button-new-situation"><b>New situation</b><small>Describe what came up</small></button>
              {situations.map((s) => (
                <button key={s.id} type="button" aria-current={openId === s.id} onClick={() => setOpenId(s.id)} data-testid={`button-situation-${s.id}`}>
                  <b>{s.data.name}</b><small>{s.data.status === 'closed' ? 'Closed' : `${(s.data.planItems || []).length} linked items`}</small>
                </button>
              ))}
            </div>
            {!situations.length && <p className="lf-muted" style={{ marginTop: 10 }}>No situations yet. When something comes up, start one here.</p>}
          </aside>

          <section className="lf-stack" aria-live="polite">
            {!open && (<>
              <div className="lf-card s4-hero-input">
                <label className="lf-field">What came up?
                  <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Our landlord says the boiler will be off for a week starting Monday and I have two kids at home." data-testid="input-situation" />
                </label>
                <HoldToTalk onUseTranscript={(t) => setText((cur) => (cur ? cur + ' ' : '') + t)} />
                <div className="lf-row-actions">
                  <button type="button" className="lf-btn" disabled={busy || !text.trim()} onClick={() => void ask(false)} data-testid="button-propose-situation">{busy ? 'Thinking it through…' : 'Suggest a plan'}</button>
                </div>
                {error && <div className="lf-notice warn" role="alert"><span>{error}</span><button type="button" className="lf-btn ghost" onClick={() => void ask(Boolean(draft))}>Try again</button></div>}
              </div>

              {busy && !draft && <Skeleton rows={4} />}

              {draft && (
                <div className="lf-card lf-stack" aria-label="Proposed plan">
                  <div className="lf-chip-row">
                    <span className="lf-chip">{draft.source === 'ai' ? 'Suggested by AI' : 'Starter plan (AI unavailable)'}</span>
                    <span className="lf-chip amber">Not saved yet</span>
                  </div>
                  <ProfessionalNotice text={draft.proposal.professionalNotice} />
                  <label className="lf-field">Situation name<input value={draft.proposal.title} onChange={(e) => setDraft({ ...draft, proposal: { ...draft.proposal, title: e.target.value } })} data-testid="input-situation-title" /></label>
                  <label className="lf-field">Notes<textarea value={draft.proposal.description} onChange={(e) => setDraft({ ...draft, proposal: { ...draft.proposal, description: e.target.value } })} /></label>

                  {draft.proposal.questions.length > 0 && (
                    <div className="lf-stack" style={{ padding: 12, border: '1px solid #383838', borderRadius: 12 }}>
                      <span className="lf-eyebrow">Optional questions</span>
                      {draft.proposal.questions.map((q, i) => (
                        <label key={q} className="lf-field">{q}<input value={answers[i] || ''} onChange={(e) => { const next = [...answers]; next[i] = e.target.value; setAnswers(next); }} placeholder="Skip if you prefer" /></label>
                      ))}
                      <button type="button" className="lf-btn ghost" disabled={busy || !answers.some((a) => a?.trim())} onClick={() => void ask(true)} data-testid="button-replan">{busy ? 'Re-planning…' : 'Update plan with my answers'}</button>
                    </div>
                  )}

                  <div>
                    <span className="lf-eyebrow">Plan, {draft.selected.size} of {draft.proposal.items.length} kept</span>
                    {draft.proposal.items.length ? draft.proposal.items.map((item) => (
                      <PlanItemEditor key={item.id} item={item} on={draft.selected.has(item.id)} onToggle={() => toggle(item.id)} onChange={updateItem} />
                    )) : <p className="lf-muted">No steps were suggested. You can still save the situation and add tasks later.</p>}
                  </div>

                  <label className="s4-approve">
                    <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-testid="checkbox-confirm-situation" />
                    <span>Create the {draft.selected.size} item{draft.selected.size === 1 ? '' : 's'} I kept. Email drafts are saved only; nothing is sent.</span>
                  </label>
                  <div className="lf-row-actions">
                    <button type="button" className="lf-btn" disabled={busy || !confirmed || !draft.proposal.title.trim()} onClick={() => void accept()} data-testid="button-accept-situation">{busy ? 'Saving…' : 'Create this plan'}</button>
                    <button type="button" className="lf-btn ghost" onClick={() => { setDraft(null); setConfirmed(false); }}>Discard</button>
                  </div>
                </div>
              )}

              {!draft && !busy && (
                <div className="lf-empty"><strong>One sentence is enough.</strong><p className="lf-muted">You will see every proposed step before anything is saved, and you can untick what you do not need.</p></div>
              )}
            </>)}

            {open && (() => {
              const joined = join(open);
              const doneCount = joined.filter((j) => j.done).length;
              const pct = joined.length ? doneCount / joined.length : 0;
              const next = joined.find((j) => !j.done && j.kind !== 'research');
              const overdue = joined.filter((j) => j.overdue);
              const drafts = (open.data.planItems || []).filter((pi) => pi.kind === 'draft').map((pi) => (snapshot?.records.email_draft || []).find((r) => r.id === pi.recordId) as LifeRecord<EmailDraftData> | undefined).filter((x): x is LifeRecord<EmailDraftData> => Boolean(x));
              return (
                <>
                  <div className="lf-card lf-stack">
                    <div className="lf-chip-row">
                      <span className={open.data.status === 'closed' ? 'lf-chip' : 'lf-chip mint'}>{open.data.status === 'closed' ? 'Closed' : 'Active'}</span>
                      {overdue.length > 0 && <span className="lf-chip amber">{overdue.length} overdue</span>}
                    </div>
                    <h2 style={{ margin: 0 }} data-testid="text-situation-name">{open.data.name}</h2>
                    {open.data.description && <p className="lf-muted">{open.data.description}</p>}
                    <ProfessionalNotice text={open.data.professionalNotice || ''} />
                    <div>
                      <div className="s4-meta" style={{ marginBottom: 6 }}><span>{doneCount} of {joined.length} done</span>{taskState === 'error' && <span>Task status could not load; progress may be incomplete.</span>}</div>
                      <div className="s4-progress" role="progressbar" aria-valuemin={0} aria-valuemax={joined.length} aria-valuenow={doneCount} aria-label="Situation progress"><span style={{ transform: `scaleX(${pct})` }} /></div>
                    </div>
                    {next && <div className="lf-notice info"><span><b>Next:</b> {next.title} <small>({next.detail})</small></span></div>}
                  </div>

                  <div className="lf-card">
                    <h3>Linked items</h3>
                    {joined.length === 0 && <p className="lf-muted">No linked items.</p>}
                    {joined.map((j) => (
                      <div key={j.id} className="s4-row">
                        <div><span className={`s4-kind ${j.kind}`}>{KIND_LABEL[j.kind]}</span><b style={{ textDecoration: j.done ? 'line-through' : undefined }}>{j.title}</b><small>{j.overdue ? 'Overdue. ' : ''}{j.detail}</small></div>
                        <div className="lf-row-actions">
                          {j.kind === 'task' && j.known !== undefined && tasks.some((t) => t.id === j.recordId) && (
                            <button type="button" className={j.done ? 'lf-btn ghost small' : 'lf-btn small'} onClick={() => void run('situation.task_done', { taskId: j.recordId, done: !j.done }, `${j.done ? 'Reopen' : 'Complete'} "${j.title}"`)} data-testid={`button-task-done-${j.id}`}>{j.done ? 'Reopen' : 'Done'}</button>
                          )}
                          {j.kind === 'reminder' && <button type="button" className="lf-btn ghost small" onClick={() => window.dispatchEvent(new CustomEvent('open-reminders'))}>Open</button>}
                          {j.kind === 'list' && <button type="button" className="lf-btn ghost small" onClick={() => window.dispatchEvent(new CustomEvent('open-lists'))}>Open</button>}
                          {j.kind === 'research' && <button type="button" className="lf-btn ghost small" onClick={() => { try { sessionStorage.setItem('research-prefill', j.title); } catch { /* optional */ } window.dispatchEvent(new CustomEvent('open-research')); }}>Look it up</button>}
                        </div>
                      </div>
                    ))}
                  </div>

                  {drafts.map((d) => (
                    <div key={d.id} className="lf-card"><h3>Draft: {d.data.subject || 'Untitled'}</h3><MailDraftReviewer key={`${d.id}:${d.version}`} record={d} projectId={open.id} /></div>
                  ))}

                  {open.data.status !== 'closed' && (
                    <div className="lf-card lf-stack">
                      {!closing
                        ? <button type="button" className="lf-btn ghost" onClick={() => setClosing(true)} data-testid="button-close-situation">Close this situation</button>
                        : <div className="lf-row-actions"><span className="lf-muted">Closing keeps every linked task, reminder and draft. It only marks the situation finished.</span>
                          <button type="button" className="lf-btn" onClick={async () => { const ok = await run('situation.close', { projectId: open.id, confirmed: true }, `Close "${open.data.name}"`); if (ok) setClosing(false); }} data-testid="button-confirm-close">Yes, close it</button>
                          <button type="button" className="lf-btn ghost" onClick={() => setClosing(false)}>Cancel</button></div>}
                    </div>
                  )}
                </>
              );
            })()}
          </section>
        </div>
      </div>
    </div>
  );
}
