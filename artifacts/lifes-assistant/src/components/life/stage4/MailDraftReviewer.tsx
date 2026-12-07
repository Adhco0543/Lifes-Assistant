import { useState } from 'react';
import '../life.css';
import './stage4.css';
import { useLife } from '../LifeContext';
import type { LifeRecord } from '../../../lib/lifeApi';
import { buildMailto, canShare, draftProblems, plainDraft, type EmailDraftData, type EmailTone } from '../../../lib/stage4Api';

export const TONES: Array<[EmailTone, string]> = [['professional', 'Professional'], ['friendly', 'Friendly'], ['brief', 'Brief'], ['firm', 'Firm but polite'], ['warm', 'Warm']];

const STATUS_COPY: Record<string, string> = {
  draft: 'Draft, not sent',
  handed_to_mail_app: 'Handed to your mail app or clipboard. Bella cannot see whether it was sent.',
  marked_sent_by_user: 'You marked this as sent. This is your note, not a delivery receipt.',
};

type Method = 'mailto' | 'share' | 'copy';

/** Parents should key this by record id + version so it re-syncs after saves. Review, save and hand off one email_draft record. Nothing is ever sent from here. */
export default function MailDraftReviewer({ record, projectId, onSaved }: { record?: LifeRecord<EmailDraftData>; projectId?: string; onSaved?: (id: string) => void }) {
  const { run } = useLife();
  const [to, setTo] = useState(record?.data.to || '');
  const [subject, setSubject] = useState(record?.data.subject || '');
  const [body, setBody] = useState(record?.data.body || '');
  const [tone, setTone] = useState<string>(record?.data.tone || 'professional');
  const [approved, setApproved] = useState(false);
  const [method, setMethod] = useState<Method>('mailto');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmSent, setConfirmSent] = useState(false);
  const id = record?.id;


  const dirty = !record || to !== record.data.to || subject !== record.data.subject || body !== record.data.body || tone !== record.data.tone;
  const problems = draftProblems({ to, subject, body });
  const mailto = buildMailto({ to, subject, body });
  const tooLong = !problems.length && !mailto;
  const shareOk = canShare();
  const status = record?.data.status || 'draft';

  const save = async () => {
    setBusy(true); setMessage(''); setApproved(false);
    const pid = projectId || record?.data.projectId;
    const result = await run('email.save', { ...(id ? { id, version: record?.version } : {}), to: to.trim(), subject: subject.trim(), body, tone, ...(pid ? { projectId: pid } : {}) }, `Save email draft "${subject.trim() || 'untitled'}"`);
    setBusy(false);
    if (result) { setMessage('Draft saved. Nothing was sent.'); const newId = result.record?.id; if (newId) onSaved?.(newId); }
    else setMessage('Draft not saved yet. See the retry panel above.');
  };

  const handOff = async () => {
    if (!id || dirty || problems.length || !approved) return;
    setBusy(true); setMessage('');
    let invoked = false;
    let note = '';
    try {
      if (method === 'mailto') {
        if (!mailto) throw new Error('This message is too long to open safely in a mail app link. Use Copy instead.');
        const a = document.createElement('a'); a.href = mailto; a.rel = 'noopener'; a.click();
        invoked = true; note = 'Your mail app was asked to open with this message. Check it there and press Send yourself if you want it sent.';
      } else if (method === 'share') {
        if (!shareOk) throw new Error('Sharing is not supported in this browser. Use Copy instead.');
        await navigator.share({ title: subject, text: plainDraft({ to, subject, body }) });
        invoked = true; note = 'The share sheet accepted the message. Where it went next is up to the app you chose.';
      } else {
        await navigator.clipboard.writeText(plainDraft({ to, subject, body }));
        invoked = true; note = 'Copied to your clipboard. Paste it into your mail app.';
      }
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      setMessage(aborted ? 'Sharing was cancelled. Nothing was recorded.' : error instanceof Error ? error.message : 'The browser blocked this handoff. Nothing was recorded.');
    }
    if (invoked) {
      const recorded = await run('email.handoff', { draftId: id, confirmed: true, method }, `Record handoff of "${subject}"`);
      setMessage(recorded ? `${note} Bella recorded the handoff only; it cannot confirm delivery.` : `${note} The handoff record did not save; see the retry panel.`);
      setApproved(false);
    }
    setBusy(false);
  };

  const markSent = async () => {
    if (!id) return;
    setBusy(true);
    const ok = await run('email.mark_sent', { draftId: id, confirmed: true }, `Mark "${subject}" as sent by me`);
    setBusy(false); setConfirmSent(false);
    setMessage(ok ? 'Marked as sent by you. This is your own note, not proof of delivery.' : 'Could not record that yet. See the retry panel.');
  };

  return (
    <div className="lf-stack" aria-label="Email draft review">
      <div className="lf-chip-row">
        <span className={status === 'draft' ? 'lf-chip' : 'lf-chip mint'} data-testid="status-email-draft">{STATUS_COPY[status] || status}</span>
        {dirty && <span className="lf-chip amber">Unsaved changes</span>}
      </div>
      <div className="lf-grid2">
        <label className="lf-field">To<input type="email" value={to} onChange={(e) => { setApproved(false); setTo(e.target.value.replace(/[\r\n]/g, '')); }} placeholder="name@example.com" autoComplete="email" data-testid="input-draft-to" /></label>
        <label className="lf-field">Tone<select value={tone} onChange={(e) => { setApproved(false); setTone(e.target.value); }} data-testid="select-draft-tone">{TONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      </div>
      <label className="lf-field">Subject<input value={subject} onChange={(e) => { setApproved(false); setSubject(e.target.value.replace(/[\r\n]/g, '')); }} data-testid="input-draft-subject" /></label>
      <label className="lf-field">Message<textarea value={body} onChange={(e) => { setApproved(false); setBody(e.target.value); }} style={{ minHeight: 180 }} data-testid="input-draft-body" /></label>
      {problems.length > 0 && <p className="lf-muted" role="note">{problems.join(' ')}</p>}
      <div className="lf-row-actions">
        <button type="button" className="lf-btn" disabled={busy || !dirty || !body.trim()} onClick={() => void save()} data-testid="button-save-draft">{busy ? 'Saving…' : id ? 'Save changes' : 'Save draft'}</button>
      </div>

      <fieldset className="lf-card lf-stack" style={{ margin: 0 }}>
        <legend className="lf-eyebrow" style={{ padding: '0 6px' }}>Hand off to your own mail</legend>
        <p className="lf-muted">Bella does not send this. You choose how it leaves, then send it yourself from your mail app.</p>
        <div className="lf-chip-row" role="radiogroup" aria-label="Handoff method">
          {([['mailto', 'Open in mail app'], ['share', 'Share sheet'], ['copy', 'Copy']] as Array<[Method, string]>).map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={method === m} className={method === m ? 'lf-btn small' : 'lf-btn ghost small'}
              disabled={(m === 'share' && !shareOk) || (m === 'mailto' && tooLong)} onClick={() => { setApproved(false); setMethod(m); }} data-testid={`button-method-${m}`}>{label}</button>
          ))}
        </div>
        {tooLong && <p className="lf-muted">This message is longer than a mail link can carry reliably, so use Copy.</p>}
        {!id && <p className="lf-muted">Save the draft first.</p>}
        {id && dirty && <p className="lf-muted">Save your changes first so the record matches what leaves.</p>}
        <label className="s4-approve">
          <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} disabled={!id || dirty || problems.length > 0} data-testid="checkbox-approve-handoff" />
          <span>I reviewed the recipient <b>{to || '(none)'}</b>, the subject and the message, and I approve handing it to {method === 'copy' ? 'my clipboard' : method === 'share' ? 'my device share sheet' : 'my mail app'}.</span>
        </label>
        <button type="button" className="lf-btn" disabled={busy || !approved || !id || dirty || problems.length > 0 || (method === 'mailto' && tooLong)} onClick={() => void handOff()} data-testid="button-handoff">
          {method === 'copy' ? 'Copy approved draft' : method === 'share' ? 'Open share sheet' : 'Open in my mail app'}
        </button>
        {id && status === 'handed_to_mail_app' && (
          confirmSent
            ? <div className="lf-row-actions"><span className="lf-muted">Only confirm if you actually sent it yourself.</span><button type="button" className="lf-btn" disabled={busy} onClick={() => void markSent()} data-testid="button-confirm-sent">Yes, I sent it</button><button type="button" className="lf-btn ghost" onClick={() => setConfirmSent(false)}>Cancel</button></div>
            : <button type="button" className="lf-btn ghost" onClick={() => setConfirmSent(true)} data-testid="button-mark-sent">I sent it myself</button>
        )}
      </fieldset>
      {message && <p className="lf-notice info" role="status" style={{ margin: 0 }}>{message}</p>}
    </div>
  );
}
