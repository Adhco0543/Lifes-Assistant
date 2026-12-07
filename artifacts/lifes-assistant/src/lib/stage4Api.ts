import { authenticatedFetch } from './authenticatedFetch';
import { LifeApiError } from './lifeApi';

/* ---------- Record data shapes (kind -> data) ---------- */
export type PlanItemKind = 'task' | 'reminder' | 'list' | 'draft' | 'research';
export type ProposalItem = {
  id: string; kind: PlanItemKind; title: string; localDateTime: string | null; items: string[];
  to: string; subject: string; body: string; query: string;
};
export type SituationProposal = {
  title: string; description: string; timeZone: string; professionalNotice: string;
  questions: string[]; items: ProposalItem[];
};
export type ProjectData = {
  name: string; description?: string; isSituation?: boolean; status?: 'active' | 'closed' | string;
  planItems?: Array<{ id: string; kind: PlanItemKind; recordId: string; title: string }>;
  professionalNotice?: string; timeZone?: string; closedAt?: number;
};
export type InventoryItem = { id: string; label: string; onHand: number; unit: string; reorderAt: number; orderAmount: number; supplier: string; cost: number | null; location: string };
export type InventoryData = { title: string; items: InventoryItem[] };
export type InventoryAdjustmentData = { inventoryId: string; itemId: string; delta: number; before: number; after: number; reason: string };
export type RoutineRepeat = 'daily' | 'weekdays' | 'weekly';
export type RoutineData = { title: string; timeZone: string; localDateTime: string; repeat: RoutineRepeat; weekDays: number[]; items: Array<{ id: string; label: string; checked: boolean }>; status: 'active' | 'cancelled' | string; nextAt: number | null };
export type RoutineRunData = { routineId: string; title: string; missed: string[]; endedAt: number };
export type Ingredient = { label: string; quantity: number; unit: string; section: string };
export type MealDay = { day: string; meal: string; servings: number; ingredients: Ingredient[] };
export type MealPlanData = { weekStart: string; days: MealDay[] };
/** Must match the server's email draft tone enum. */
export type EmailTone = 'professional' | 'friendly' | 'brief' | 'firm' | 'warm';
export type EmailDraftStatus = 'draft' | 'handed_to_mail_app' | 'marked_sent_by_user';
export type EmailDraftData = { to: string; subject: string; body: string; tone: EmailTone | string; projectId?: string; status: EmailDraftStatus };

export type ResearchDomain = 'general' | 'legal' | 'medical' | 'tax' | 'safety' | 'product';
export type ResearchFinding = { sourceId: string; title: string; url: string; sourceType: string; quote: string; sourceDate: string | null };
export type ResearchResult = {
  researchId: string; question: string; domain: ResearchDomain; jurisdiction: string; needsJurisdiction: boolean;
  notice: string; findings: ResearchFinding[]; summary: string; unconfirmed: string[]; checkedAt: number | string; changed?: boolean;
};
export type MailOptions = { mailApp: boolean; inAppConfigured: boolean; notice: string };

async function readError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null;
  const text = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : '';
  return (text || `Request failed (${response.status}).`).slice(0, 240);
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await authenticatedFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new LifeApiError(await readError(response), response.status);
  return response.json() as Promise<T>;
}

export const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v : '').slice(0, max);
function normalizeItem(raw: any, index: number): ProposalItem {
  const kinds: PlanItemKind[] = ['task', 'reminder', 'list', 'draft', 'research'];
  return {
    id: str(raw?.id, 80) || `item_${index}`,
    kind: kinds.includes(raw?.kind) ? raw.kind : 'task',
    title: str(raw?.title, 200),
    localDateTime: typeof raw?.localDateTime === 'string' && raw.localDateTime ? raw.localDateTime.slice(0, 16) : null,
    items: Array.isArray(raw?.items) ? raw.items.filter((x: unknown) => typeof x === 'string').slice(0, 60) : [],
    to: str(raw?.to, 320), subject: str(raw?.subject, 300), body: str(raw?.body, 8000), query: str(raw?.query, 600),
  };
}

export async function proposeSituation(description: string, timeZone: string, answers?: string) {
  const body = await postJson<any>('/api/life/stage4/propose', { kind: 'situation', description: description.slice(0, 4000), timeZone, ...(answers ? { answers: answers.slice(0, 2000) } : {}) });
  const p = body?.proposal;
  if (!p || typeof p !== 'object') throw new LifeApiError('No plan came back. Nothing was created.', 502);
  const proposal: SituationProposal = {
    title: str(p.title, 200), description: str(p.description, 4000), timeZone: str(p.timeZone, 80) || timeZone,
    professionalNotice: str(p.professionalNotice, 1200),
    questions: Array.isArray(p.questions) ? p.questions.filter((q: unknown) => typeof q === 'string').slice(0, 3) : [],
    items: Array.isArray(p.items) ? p.items.map(normalizeItem) : [],
  };
  return { proposalId: String(body.proposalId || ''), proposal, source: body.source === 'ai' ? 'ai' as const : 'preset' as const };
}

export async function proposeMealPlan(description: string, timeZone: string) {
  const body = await postJson<any>('/api/life/stage4/propose', { kind: 'meal_plan', description: description.slice(0, 2000), timeZone });
  const p = body?.proposal;
  if (!p || !Array.isArray(p.days)) throw new LifeApiError('No meal plan came back. Nothing was saved.', 502);
  return { proposal: normalizeMealPlan(p), source: body.source === 'ai' ? 'ai' as const : 'preset' as const };
}

export function normalizeMealPlan(p: any): MealPlanData {
  return {
    weekStart: str(p?.weekStart, 10),
    days: (Array.isArray(p?.days) ? p.days : []).slice(0, 14).map((d: any) => ({
      day: str(d?.day, 40), meal: str(d?.meal, 200), servings: Number(d?.servings) || 1,
      ingredients: (Array.isArray(d?.ingredients) ? d.ingredients : []).slice(0, 40).map((i: any) => ({ label: str(i?.label, 120), quantity: Number(i?.quantity) || 0, unit: str(i?.unit, 30), section: str(i?.section, 60) })),
    })),
  };
}

export async function lookUp(input: { question: string; domain: ResearchDomain; jurisdiction: string; previousNoteId?: string }): Promise<ResearchResult> {
  const body = await postJson<any>('/api/life/research', {
    question: input.question.slice(0, 1200), domain: input.domain, jurisdiction: input.jurisdiction.slice(0, 120),
    ...(input.previousNoteId ? { previousNoteId: input.previousNoteId } : {}),
  });
  if (!body || typeof body !== 'object') throw new LifeApiError('Unexpected research response.', 502);
  return {
    researchId: str(body.researchId, 120), question: str(body.question, 1200), domain: body.domain || input.domain,
    jurisdiction: str(body.jurisdiction, 120), needsJurisdiction: Boolean(body.needsJurisdiction), notice: str(body.notice, 1200),
    findings: (Array.isArray(body.findings) ? body.findings : []).slice(0, 12).map((f: any) => ({
      sourceId: str(f?.sourceId, 120), title: str(f?.title, 300), url: safeHttpUrl(str(f?.url, 2000)), sourceType: str(f?.sourceType, 60),
      quote: str(f?.quote, 1600), sourceDate: typeof f?.sourceDate === 'string' ? f.sourceDate : null,
    })),
    summary: str(body.summary, 4000), unconfirmed: (Array.isArray(body.unconfirmed) ? body.unconfirmed : []).filter((u: unknown) => typeof u === 'string').slice(0, 10),
    checkedAt: body.checkedAt ?? Date.now(), changed: typeof body.changed === 'boolean' ? body.changed : undefined,
  };
}

export function safeHttpUrl(url: string): string {
  try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : ''; } catch { return ''; }
}

export async function getMailOptions(): Promise<MailOptions> {
  const response = await authenticatedFetch('/api/life/mail/options', { cache: 'no-store' });
  if (!response.ok) throw new LifeApiError(await readError(response), response.status);
  const body = await response.json();
  return { mailApp: body?.mailApp !== false, inAppConfigured: body?.inAppConfigured === true, notice: str(body?.notice, 600) };
}

/* ---------- Mail handoff helpers (browser-only, nothing is sent) ---------- */
export const MAILTO_LIMIT = 1800;
const EMAIL_RE = /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[^\s@<>(),;:"[\]]{2,}$/;
export function validRecipient(to: string) { return EMAIL_RE.test(to.trim()) && to.trim().length <= 254; }
export function hasHeaderBreak(value: string) { return /[\r\n]/.test(value); }
export function draftProblems(d: { to: string; subject: string; body: string }): string[] {
  const out: string[] = [];
  if (!validRecipient(d.to)) out.push('Enter one valid recipient address.');
  if (hasHeaderBreak(d.to) || hasHeaderBreak(d.subject)) out.push('Recipient and subject cannot contain line breaks.');
  if (!d.subject.trim()) out.push('Add a subject.');
  if (!d.body.trim()) out.push('Add a message body.');
  return out;
}
/** Returns null when the link would be too long for reliable mail-app handoff. */
export function buildMailto(d: { to: string; subject: string; body: string }): string | null {
  if (draftProblems(d).length) return null;
  const to = encodeURIComponent(d.to.trim()).replace(/%40/g, '@');
  const url = `mailto:${to}?subject=${encodeURIComponent(d.subject.trim())}&body=${encodeURIComponent(d.body.replace(/\r?\n/g, '\r\n'))}`;
  return url.length > MAILTO_LIMIT ? null : url;
}
export function plainDraft(d: { to: string; subject: string; body: string }) { return `To: ${d.to}\nSubject: ${d.subject}\n\n${d.body}`; }
export const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

export function localNow(timeZone = deviceZone()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(Date.now());
    const g = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
  } catch { return new Date().toISOString().slice(0, 16); }
}
export function formatWhen(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === '') return 'unknown time';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
