import { authenticatedFetch } from './authenticatedFetch';
import { toolShipped } from './featureFlags';

export type LifeKind = 'list' | 'reminder' | 'reminder_occurrence' | 'tracker' | 'tracker_entry'
  | 'inventory' | 'inventory_adjustment' | 'routine' | 'routine_run' | 'meal_plan' | 'email_draft' | 'project';
export type LifeRecord<T = Record<string, any>> = { id: string; kind: LifeKind; data: T; createdAt: number; updatedAt: number; version: string };
export type ListCategory = 'grocery' | 'shopping' | 'materials' | 'other';
export type ListItem = { id?: string; label: string; quantity: number | null; unit: string; note: string; section: string; checked: boolean; order: number };
export type ListData = { title: string; category: ListCategory; items: ListItem[]; projectId?: string; quoteId?: string; isEstimate: boolean; assumptions: string[] };
export type FieldType = 'text' | 'number' | 'datetime' | 'boolean' | 'choice';
export type TrackerField = { id: string; label: string; type: FieldType; choices?: string[]; required?: boolean };
export type TrackerData = { title: string; fields: TrackerField[]; watchOpen: boolean; dueField?: string };
export type TrackerEntryData = { trackerId: string; values: Record<string, any>; done: boolean };
export type Repeat = 'once' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';
export type ReminderData = { title: string; localDateTime: string; timeZone: string; repeat: Repeat; weekDays: number[]; channels: { push: boolean; email: boolean }; nextAt: number | null; status: 'active' | 'done' | 'cancelled' };
export type OccurrenceData = { reminderId: string; title: string; dueAt: number; status: 'due' | 'done'; timeZone: string };
export type Notifications = {
  pushConfigured: boolean; emailConfigured: boolean; pushSubscribed: boolean; publicKey: string | null;
  /** Stage 4: in-app checks run only while the app is open; no background scheduler is promised. */
  inAppActive?: boolean; backgroundActive?: boolean; backgroundNotice?: string; pushDeliveryVerified?: boolean;
};
export type Tone = 'concise' | 'balanced' | 'detailed';
export type Setup = {
  version: 1; roleText: string; roleSummary: string; mode: 'everyday' | 'business' | 'mix';
  toolOrder: string[]; hiddenTools: string[]; examplePrompts: string[];
  starterLists: Array<{ title: string; category: ListCategory }>;
  starterTrackers: Array<{ title: string; fields: TrackerField[]; watchOpen: boolean; dueField?: string }>;
  radarFocus: string[]; tone: Tone; placeholderText: string;
};

export const TOOL_IDS = ['radar', 'chat', 'tasks', 'lists', 'reminders', 'trackers', 'materials', 'quotes', 'email', 'people', 'projects', 'memory', 'brief', 'search', 'situations', 'research', 'inventory', 'household', 'appointments'].filter(toolShipped) as readonly string[];
export const TOOL_LABELS: Record<string, string> = {
  radar: 'Life Radar', chat: 'Chat', tasks: 'Tasks', lists: 'Lists', reminders: 'Reminders', trackers: 'Trackers', materials: 'Materials',
  quotes: 'Quotes', email: 'Email drafts', people: 'People', projects: 'Projects', memory: 'Memory', brief: 'Focus Brief', search: 'Search',
  situations: 'Something came up', research: 'Look it up', inventory: 'Inventory', household: 'Household', appointments: 'Appointments',
};

export class LifeApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function readError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null;
  const text = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : '';
  return (text || `Request failed (${response.status}).`).slice(0, 240);
}

export type TrackerProposal = { id: string; kind: 'tracker-proposal'; data: TrackerData & { confirmed?: boolean }; createdAt: number };
export type LifeSnapshot = {
  trackerProposals: TrackerProposal[];
  records: Record<LifeKind, LifeRecord[]>; tailoring: Setup | null; invitationDismissed: boolean; notifications: Notifications;
};

const KINDS: LifeKind[] = ['list', 'reminder', 'reminder_occurrence', 'tracker', 'tracker_entry', 'inventory', 'inventory_adjustment', 'routine', 'routine_run', 'meal_plan', 'email_draft', 'project'];

async function fetchKind(kind: LifeKind) {
  const out: LifeRecord[] = [];
  let offset: number | null = 0;
  let meta: any = null;
  for (let page = 0; offset !== null && page < 50; page++) {
    const response = await authenticatedFetch(`/api/life?kind=${kind}&offset=${offset}&limit=200`);
    if (!response.ok) throw new LifeApiError(await readError(response), response.status);
    const body = await response.json();
    if (!body || !Array.isArray(body.records)) throw new LifeApiError('Unexpected workspace response.', 500);
    meta = body;
    out.push(...body.records);
    offset = typeof body.nextOffset === 'number' ? body.nextOffset : null;
  }
  return { records: out, meta };
}

/** Failures throw; callers must never treat them as empty. */
export async function fetchLifeSnapshot(): Promise<LifeSnapshot> {
  const results = await Promise.all(KINDS.map(fetchKind));
  const records = {} as Record<LifeKind, LifeRecord[]>;
  KINDS.forEach((kind, index) => { records[kind] = results[index].records; });
  const meta = results[0].meta || {};
  return {
    records,
    trackerProposals: Array.isArray(meta.trackerProposals) ? meta.trackerProposals.filter((p: any) => p && typeof p.id === 'string' && p.data && Array.isArray(p.data.fields)) : [],
    tailoring: meta.tailoring || null,
    invitationDismissed: Boolean(meta.invitationDismissed),
    notifications: meta.notifications || { pushConfigured: false, emailConfigured: false, pushSubscribed: false, publicKey: null },
  };
}

export type CommandResult = { record?: LifeRecord; result?: any; receipt?: any; replayed?: boolean };

export async function postCommand(requestId: string, action: string, payload: unknown): Promise<CommandResult> {
  const response = await authenticatedFetch('/api/life/command', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, action, payload }),
  });
  if (!response.ok) throw new LifeApiError(await readError(response), response.status);
  return response.json();
}

export async function sweepReminders(): Promise<void> {
  const response = await authenticatedFetch('/api/life/reminders/sweep', { method: 'POST' });
  if (!response.ok) throw new LifeApiError(await readError(response), response.status);
}

export async function setNotifications(body: { enabled: boolean; subscription?: unknown }): Promise<Notifications> {
  const response = await authenticatedFetch('/api/life/notifications', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new LifeApiError(await readError(response), response.status);
  const result = await response.json();
  return result.notifications || result;
}

export async function proposeTailoring(role: string, mode: Setup['mode']): Promise<{ proposal: Setup; source: 'ai' | 'preset' }> {
  try {
    const response = await authenticatedFetch('/api/life/tailoring/propose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: role.slice(0, 1200), mode }),
    });
    if (!response.ok) throw new Error(String(response.status));
    const body = await response.json();
    if (!body?.proposal) throw new Error('empty');
    return { proposal: normalizeSetup(body.proposal, role, mode), source: body.source === 'ai' ? 'ai' : 'preset' };
  } catch {
    return { proposal: buildPreset(role, mode), source: 'preset' };
  }
}

const f = (id: string, label: string, type: FieldType, extra: Partial<TrackerField> = {}): TrackerField => ({ id, label, type, ...extra });

type PresetDef = Omit<Setup, 'version' | 'roleText' | 'mode'>;
export const ROLE_EXAMPLES: Array<{ id: string; label: string; text: string; match: RegExp; preset: PresetDef }> = [
  { id: 'carpenter', label: 'Carpenter', text: 'I run a small carpentry business. I quote jobs, buy materials and chase clients.', match: /carpent|joiner|builder|contractor|trade|plumb|electric|roof|handyman/i, preset: {
    roleSummary: 'Carpenter running quotes, materials and client jobs', toolOrder: ['radar', 'situations', 'materials', 'lists', 'quotes', 'inventory', 'reminders', 'chat', 'projects', 'people', 'tasks', 'email'], hiddenTools: ['memory'],
    examplePrompts: ['Make a materials list for a 12 by 10 deck.', 'Turn the Harris kitchen list into a quote.', 'Remind me Thursday at 7 to pick up timber.', 'Which quotes have not been answered this week?'],
    starterLists: [{ title: 'Job materials', category: 'materials' }, { title: 'Van restock', category: 'shopping' }],
    starterTrackers: [{ title: 'Jobs', fields: [f('client', 'Client', 'text', { required: true }), f('stage', 'Stage', 'choice', { choices: ['Quoted', 'Booked', 'In progress', 'Invoiced'] }), f('due', 'Start date', 'datetime')], watchOpen: true, dueField: 'due' }],
    radarFocus: ['Unanswered quotes', 'Material pickups', 'Job start dates'], tone: 'concise', placeholderText: 'Quote the Harris deck or list what I need for Monday…' } },
  { id: 'receptionist', label: 'Receptionist', text: 'I work front desk. I juggle callbacks, appointments and messages for the team.', match: /reception|front desk|admin|office/i, preset: {
    roleSummary: 'Receptionist handling callbacks, appointments and messages', toolOrder: ['radar', 'appointments', 'reminders', 'trackers', 'chat', 'email', 'situations', 'tasks', 'people', 'lists'], hiddenTools: ['materials', 'quotes', 'inventory'],
    examplePrompts: ['Log a callback for Mrs. Patel about her booking.', 'Remind me at 4:45 to lock the supply cupboard.', 'Draft a polite reschedule message.', 'Which callbacks are still open?'],
    starterLists: [{ title: 'Office supplies', category: 'shopping' }],
    starterTrackers: [{ title: 'Callbacks', fields: [f('name', 'Caller', 'text', { required: true }), f('phone', 'Phone', 'text'), f('reason', 'Reason', 'text'), f('by', 'Call back by', 'datetime')], watchOpen: true, dueField: 'by' }],
    radarFocus: ['Open callbacks', 'Appointment changes'], tone: 'concise', placeholderText: 'Log a callback or remind me to…' } },
  { id: 'nurse', label: 'Nurse', text: 'I am a nurse working rotating shifts. I need to keep track of shifts, training and home admin.', match: /nurse|clinic|hospital|shift|carer|caregiver|caring for|care worker/i, preset: {
    roleSummary: 'Nurse balancing shifts, training and home life', toolOrder: ['radar', 'reminders', 'household', 'lists', 'trackers', 'research', 'situations', 'chat', 'tasks', 'people'], hiddenTools: ['quotes', 'materials', 'inventory'],
    examplePrompts: ['Remind me the night before every Tuesday shift.', 'Track my CPD hours.', 'Make a grocery list for a week of night shifts.', 'What do I need to sort before my next long run of shifts?'],
    starterLists: [{ title: 'Groceries', category: 'grocery' }],
    starterTrackers: [{ title: 'Training hours', fields: [f('course', 'Course', 'text', { required: true }), f('hours', 'Hours', 'number'), f('date', 'Date', 'datetime')], watchOpen: false }],
    radarFocus: ['Shift prep', 'Certification renewals'], tone: 'balanced', placeholderText: 'Remind me before my shift or add to groceries…' } },
  { id: 'parent', label: 'Parent', text: 'I am a parent of two. School forms, groceries, activities and appointments are what slip.', match: /parent|mum|mom|dad|kids|family/i, preset: {
    roleSummary: 'Parent keeping school, food and appointments in line', toolOrder: ['radar', 'household', 'situations', 'lists', 'reminders', 'appointments', 'chat', 'trackers', 'tasks', 'people'], hiddenTools: ['quotes', 'materials', 'projects', 'inventory'],
    examplePrompts: ['Add milk, bread and apples to groceries.', 'Remind me every Friday at 8 about library books.', 'Track school forms and when they are due.', 'What is coming up for the kids this week?'],
    starterLists: [{ title: 'Groceries', category: 'grocery' }, { title: 'School things', category: 'shopping' }],
    starterTrackers: [{ title: 'School forms', fields: [f('form', 'Form', 'text', { required: true }), f('child', 'Child', 'text'), f('due', 'Due', 'datetime')], watchOpen: true, dueField: 'due' }],
    radarFocus: ['School deadlines', 'Appointments'], tone: 'balanced', placeholderText: 'Add to groceries or remind me about…' } },
  { id: 'student', label: 'Student', text: 'I am a university student. Assignments, reading and a part-time job are what I need help with.', match: /student|study|college|university|school/i, preset: {
    roleSummary: 'Student managing assignments, reading and work shifts', toolOrder: ['radar', 'trackers', 'reminders', 'research', 'situations', 'chat', 'lists', 'tasks', 'brief'], hiddenTools: ['quotes', 'materials', 'inventory'],
    examplePrompts: ['Track my assignments and due dates.', 'Remind me two days before each deadline.', 'Break my essay into steps.', 'Make a cheap shopping list for the week.'],
    starterLists: [{ title: 'Weekly shop', category: 'grocery' }],
    starterTrackers: [{ title: 'Assignments', fields: [f('module', 'Module', 'text', { required: true }), f('title', 'Assignment', 'text'), f('due', 'Due', 'datetime')], watchOpen: true, dueField: 'due' }],
    radarFocus: ['Assignment deadlines'], tone: 'detailed', placeholderText: 'Track an assignment or remind me to…' } },
  { id: 'shopowner', label: 'Shop owner', text: 'I own a small shop. Stock, suppliers, staff rota and customer orders keep me busy.', match: /shop|store|retail|owner|cafe|boutique|small business|stock|inventory/i, preset: {
    roleSummary: 'Shop owner handling stock, suppliers and orders', toolOrder: ['radar', 'inventory', 'lists', 'trackers', 'reminders', 'email', 'situations', 'chat', 'people', 'quotes'], hiddenTools: ['materials'],
    examplePrompts: ['Add 3 boxes of receipt rolls to the restock list.', 'Track customer special orders.', 'Remind me every Monday at 9 to place the supplier order.', 'Draft a message to a late supplier.'],
    starterLists: [{ title: 'Restock', category: 'shopping' }],
    starterTrackers: [{ title: 'Customer orders', fields: [f('customer', 'Customer', 'text', { required: true }), f('item', 'Item', 'text'), f('status', 'Status', 'choice', { choices: ['Ordered', 'Arrived', 'Collected'] })], watchOpen: true }],
    radarFocus: ['Supplier orders', 'Customer pickups'], tone: 'concise', placeholderText: 'Add to restock or track an order…' } },
  { id: 'lawyer', label: 'Lawyer or paralegal', text: 'I am a paralegal. I track filing deadlines, look up rules and draft client emails.', match: /lawyer|attorney|paralegal|solicitor|legal|law firm|barrister/i, preset: {
    roleSummary: 'Legal work: deadlines, lookups and careful client emails', toolOrder: ['radar', 'research', 'email', 'trackers', 'reminders', 'situations', 'chat', 'tasks', 'people', 'projects'], hiddenTools: ['materials', 'quotes', 'inventory'],
    examplePrompts: ['Look up the filing deadline rules for small claims in my state.', 'Track court dates and filing deadlines.', 'Draft a short update email to a client.', 'Remind me three days before each filing deadline.'],
    starterLists: [{ title: 'Office supplies', category: 'shopping' }],
    starterTrackers: [{ title: 'Deadlines', fields: [f('matter', 'Matter', 'text', { required: true }), f('what', 'What is due', 'text'), f('due', 'Due', 'datetime')], watchOpen: true, dueField: 'due' }],
    radarFocus: ['Filing deadlines', 'Client follow-ups'], tone: 'detailed', placeholderText: 'Look up a rule or draft a client update…' } },
  { id: 'other', label: 'Something else', text: 'My days are a mix. I want help when something comes up and with the things that slip.', match: /^\s*(other|something else|mixed|not sure)\s*$/i, preset: {
    roleSummary: 'A mixed everyday workspace', toolOrder: ['radar', 'situations', 'reminders', 'lists', 'household', 'research', 'chat', 'tasks', 'email'], hiddenTools: ['quotes', 'materials', 'inventory'],
    examplePrompts: ['Something came up: my car failed its inspection.', 'Remind me tomorrow at 9 to call the dentist.', 'Make a grocery list for this week.', 'Look up how to dispute a parking ticket here.'],
    starterLists: [{ title: 'To get', category: 'shopping' }],
    starterTrackers: [],
    radarFocus: ['Things that slip'], tone: 'balanced', placeholderText: 'Tell me what came up…' } },
];

export function buildPreset(role: string, mode: Setup['mode']): Setup {
  const found = ROLE_EXAMPLES.find((example) => example.match.test(role)) || (mode === 'business' ? ROLE_EXAMPLES[0] : ROLE_EXAMPLES[3]);
  const preset = JSON.parse(JSON.stringify(found.preset));
  preset.toolOrder = preset.toolOrder.filter(toolShipped);
  preset.hiddenTools = preset.hiddenTools.filter(toolShipped);
  return { version: 1, roleText: role, mode, ...preset };
}

export function normalizeSetup(value: any, role = '', mode: Setup['mode'] = 'mix'): Setup {
  const base = buildPreset(role, mode);
  if (!value || typeof value !== 'object') return base;
  const strings = (input: unknown, max: number) => Array.isArray(input) ? input.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).slice(0, max) : [];
  const allowed = new Set<string>(TOOL_IDS);
  const toolOrder = strings(value.toolOrder, 20).filter((id) => allowed.has(id));
  const prompts = strings(value.examplePrompts, 6);
  return {
    version: 1,
    roleText: typeof value.roleText === 'string' ? value.roleText : role,
    roleSummary: typeof value.roleSummary === 'string' ? value.roleSummary : base.roleSummary,
    mode: value.mode === 'everyday' || value.mode === 'business' || value.mode === 'mix' ? value.mode : mode,
    toolOrder: toolOrder.length ? toolOrder : base.toolOrder,
    hiddenTools: strings(value.hiddenTools, 20).filter((id) => allowed.has(id)),
    examplePrompts: prompts.length >= 4 ? prompts : base.examplePrompts,
    starterLists: Array.isArray(value.starterLists) ? value.starterLists.filter((item: any) => item && typeof item.title === 'string').slice(0, 6) : [],
    starterTrackers: Array.isArray(value.starterTrackers) ? value.starterTrackers.filter((item: any) => item && typeof item.title === 'string' && Array.isArray(item.fields)).slice(0, 4) : [],
    radarFocus: strings(value.radarFocus, 8),
    tone: value.tone === 'concise' || value.tone === 'detailed' ? value.tone : 'balanced',
    placeholderText: typeof value.placeholderText === 'string' ? value.placeholderText : base.placeholderText,
  };
}

export function listToPlainText(list: ListData): string {
  const lines = [list.title, ''];
  const sections = new Map<string, ListItem[]>();
  [...list.items].sort((a, b) => a.order - b.order).forEach((item) => {
    const key = item.section || 'Other';
    sections.set(key, [...(sections.get(key) || []), item]);
  });
  sections.forEach((items, section) => {
    if (sections.size > 1) lines.push(section.toUpperCase());
    items.forEach((item) => {
      const qty = item.quantity !== null && item.quantity !== undefined ? `${item.quantity}${item.unit ? ' ' + item.unit : ''} ` : '';
      lines.push(`[${item.checked ? 'x' : ' '}] ${qty}${item.label}${item.note ? ' (' + item.note + ')' : ''}`);
    });
    lines.push('');
  });
  if (list.isEstimate && list.assumptions?.length) lines.push('Estimate assumptions:', ...list.assumptions.map((a) => '- ' + a));
  return lines.join('\n').trim();
}

export function newId(prefix: string) {
  return `${prefix}_${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)}`;
}

/** Strict payload builders: only schema fields leave the browser. */
export function cleanField(f: TrackerField): TrackerField {
  return { id: String(f.id), label: String(f.label || '').trim(), type: f.type, ...(f.type === 'choice' ? { choices: (f.choices || []).map((c) => String(c).trim()).filter(Boolean) } : {}), ...(f.required ? { required: true } : {}) };
}
export function cleanItem(i: ListItem): ListItem {
  return { ...(i.id ? { id: i.id } : {}), label: String(i.label || ''), quantity: typeof i.quantity === 'number' && Number.isFinite(i.quantity) ? i.quantity : null, unit: String(i.unit || ''), note: String(i.note || ''), section: String(i.section || ''), checked: Boolean(i.checked), order: Number(i.order) || 0 };
}
export function listSavePayload(id: string | undefined, version: string | undefined, d: ListData) {
  return {
    ...(id ? { id } : {}), ...(version !== undefined ? { version } : {}),
    title: d.title, category: d.category, items: (d.items || []).map(cleanItem),
    ...(d.projectId ? { projectId: d.projectId } : {}), ...(d.quoteId ? { quoteId: d.quoteId } : {}),
    isEstimate: Boolean(d.isEstimate), assumptions: (d.assumptions || []).map(String),
  };
}
