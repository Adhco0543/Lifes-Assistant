import { z } from "zod";
import { DocumentStore, DocumentStoreError, type StoredDocument } from "./document-store";
import { cleanSetup, fieldSchema, firstOccurrence, itemSchema, lifeKinds, listSchema, nextOccurrence, parse, reminderSchema, stableId, trackerSchema, validateEntry } from "./life-validation";

export const unpackLife = (record: StoredDocument) => ({
  id: record.id, kind: String(record.data.kind), data: (record.data.data || {}) as Record<string, any>,
  createdAt: record.data.createdAt, updatedAt: record.data.updatedAt, version: record.updateTime,
});
const object = (value: unknown) => parse(z.record(z.string(), z.unknown()), value);
const identifier = (value: unknown) => parse(z.string().regex(/^[A-Za-z0-9_@.:-]{1,120}$/), value);
export async function ownRecord(store: DocumentStore, id: string, kind?: string) {
  const doc = await store.getDocument(`users/${store.userId}/records/${identifier(id)}`);
  if (!doc || (kind && doc.data.kind !== kind)) throw new DocumentStoreError("That item was not found in your workspace.", 404);
  return doc;
}
async function put(store: DocumentStore, kind: string, id: string, data: Record<string, unknown>, previous?: StoredDocument, version?: unknown) {
  if (version !== undefined && (!previous || previous.updateTime !== version)) throw new DocumentStoreError("This item changed elsewhere. Refresh and review your unsaved changes before retrying.", 409);
  const path = `users/${store.userId}/records/${id}`, now = Date.now();
  if (previous) await store.patchDocument(path, { kind, data, updatedAt: now }, previous.updateTime);
  else await store.createDocument(`users/${store.userId}/records`, { kind, data, createdAt: now, updatedAt: now }, id);
  return unpackLife((await store.getDocument(path))!);
}
export async function lifeLoop(store: DocumentStore, sourceId: string, title: string, detail: string, dueAt: number | null, done: boolean, view = "trackers") {
  const path = `users/${store.userId}/openLoops/${stableId("radar", sourceId)}`;
  const previous = await store.getDocument(path);
  if (done) {
    if (previous) await store.patchDocument(path, { status: "resolved", updatedAt: Date.now() }, previous.updateTime);
  } else if (!previous) await store.createDocument(`users/${store.userId}/openLoops`, {
    title: title.slice(0, 160), summary: detail.slice(0, 400), nextAction: `Open ${view} to review this item.`, source: `life-${view}`, sourceId,
    sourceExcerpt: detail.slice(0, 500), linkedView: view, type: "other", status: "open", priority: dueAt && dueAt <= Date.now() ? "high" : "medium",
    dueAt, snoozedUntil: null, createdAt: Date.now(), updatedAt: Date.now(),
  }, stableId("radar", sourceId));
  else await store.patchDocument(path, {
    title: title.slice(0, 160), summary: detail.slice(0, 400),
    sourceExcerpt: detail.slice(0, 500), dueAt, updatedAt: Date.now(),
  }, previous.updateTime);
  // Existing user snoozes/resolutions are authoritative; scans do not reopen them.
}
export async function readLifeRecords(store: DocumentStore, kind?: string, offset = 0, limit = 200) {
  if (kind && kind !== "project" && !(lifeKinds as readonly string[]).includes(kind)) throw new DocumentStoreError("Invalid record kind.", 400);
  const records = await store.query({ parentPath: `users/${store.userId}`, collectionId: "records",
    ...(kind ? { filters: [{ field: "kind", op: "EQUAL" as const, value: kind }] } : {}),
    orderBy: { field: "updatedAt", direction: "DESCENDING" }, limit, offset });
  return { records: records.filter(record => (kind === "project" && record.data.kind === "project") || (lifeKinds as readonly string[]).includes(String(record.data.kind))).map(unpackLife), nextOffset: records.length === limit ? offset + limit : null };
}
export async function executeLifeAction(store: DocumentStore, action: string, raw: unknown, requestId: string): Promise<{ record?: ReturnType<typeof unpackLife>; result?: Record<string, any> }> {
  const p = object(raw), uid = store.userId, root = `users/${uid}`, seed = stableId(uid, requestId);
  if (action === "list.save") {
    const list = parse(listSchema, p), old = list.id ? await ownRecord(store, list.id, "list") : undefined;
    const { id, version, ...data } = list;
    if (new Set(data.items.filter(item => item.id).map(item => item.id)).size !== data.items.filter(item => item.id).length) throw new DocumentStoreError("List item identifiers must be unique.", 400);
    data.items = data.items.map((item, index) => ({ ...item, id: item.id || stableId(seed, String(index)) }));
    if (data.category === "materials" && data.isEstimate && !data.assumptions.length) throw new DocumentStoreError("Calculated materials need assumptions and must be checked before buying.", 400);
    return { record: await put(store, "list", id || seed, data, old, version) };
  }
  if (["list.item.upsert", "list.item.remove", "list.clearChecked"].includes(action)) {
    const old = await ownRecord(store, identifier(p.listId), "list"), list = unpackLife(old).data;
    let items = parse(z.array(itemSchema).max(200), list.items);
    if (action === "list.item.upsert") {
      const item = parse(itemSchema, p.item), itemId = item.id || stableId(seed, "item");
      const found = items.findIndex(value => value.id === itemId);
      if (found < 0) items.push({ ...item, id: itemId }); else items[found] = { ...item, id: itemId };
      if (items.length > 200) throw new DocumentStoreError("A list can contain at most 200 items.", 400);
    } else if (action === "list.item.remove") items = items.filter(item => item.id !== identifier(p.itemId));
    else items = items.filter(item => !item.checked);
    return { record: await put(store, "list", old.id, { ...list, items }, old, p.version) };
  }
  if (action === "list.toQuote") {
    const old = await ownRecord(store, identifier(p.listId), "list"), list = unpackLife(old).data;
    const clientName = parse(z.string().trim().min(1).max(120), p.clientName);
    const draft = { clientName, projectDescription: String(list.title), items: parse(z.array(itemSchema).max(200), list.items).map(item => ({
      description: `${item.label}${item.unit ? ` (${item.unit})` : ""}`, quantity: item.quantity ?? 1, price: null,
    })), notes: "Unpriced draft from a materials list. Enter and check every unit price before using this quote.\n" + (list.assumptions || []).join("\n"),
    total: null, source: "materials-list", sourceListId: old.id, requiresPricing: true, updatedAt: Date.now() };
    await store.patchDocument(`${root}/drafts/work-quote`, { kind: "work-quote", data: draft, updatedAt: Date.now() });
    await store.patchDocument(`${root}/drafts/handoff-quote`, { kind: "handoff-quote", data: {
      clientName, projectDescription: String(list.title), notes: draft.notes, projectId: list.projectId || "", draft: "",
      requiresPricing: true, unpricedItemIds: draft.items.map((_item, index) => stableId(seed, String(index))),
      items: draft.items.map((item, index) => ({ id: stableId(seed, String(index)), item: item.description, quantity: item.quantity, price: 0 })),
      updatedAt: Date.now(),
    }, updatedAt: Date.now() });
    const record = await put(store, "quote", seed, { ...draft, title: list.title, status: "draft" });
    await put(store, "list", old.id, { ...list, quoteId: record.id }, old);
    return { record, result: { quoteId: record.id, priced: false, sent: false } };
  }
  if (action === "tracker.save") {
    const parsed = parse(trackerSchema, p), { id, version, confirmed: _confirmed, ...data } = parsed;
    const old = id ? await ownRecord(store, id, "tracker") : undefined;
    // Existing entry values would be ambiguous after field redefinitions.
    if (old && JSON.stringify(unpackLife(old).data.fields) !== JSON.stringify(data.fields)) {
      for await (const entry of store.allDocuments(`${root}/records`)) {
        if (entry.data.kind === "tracker_entry" && (entry.data.data as any)?.trackerId === id) throw new DocumentStoreError("This tracker has entries. Create a new tracker to change its fields without losing existing data.", 409);
      }
    }
    const record = await put(store, "tracker", id || seed, data, old, version);
    for await (const proposal of store.allDocuments(`${root}/drafts`)) {
      if (proposal.data.kind === "tracker-proposal" && (proposal.data.data as any)?.title === data.title) await store.deleteDocument(proposal.path);
    }
    return { record };
  }
  if (action === "tracker.entry.save") {
    const tracker = unpackLife(await ownRecord(store, identifier(p.trackerId), "tracker")).data;
    const values = validateEntry(parse(z.array(fieldSchema).max(8), tracker.fields), object(p.values));
    const id = p.id ? identifier(p.id) : seed, old = p.id ? await ownRecord(store, id, "tracker_entry") : undefined;
    if (old && unpackLife(old).data.trackerId !== p.trackerId) throw new DocumentStoreError("An entry cannot change trackers.", 400);
    const done = parse(z.boolean().default(false), p.done), dueAt = tracker.dueField && values[tracker.dueField] ? Date.parse(String(values[tracker.dueField])) : null;
    const record = await put(store, "tracker_entry", id, { trackerId: p.trackerId, title: tracker.title, values, done, dueAt }, old, p.version);
    if (tracker.watchOpen) await lifeLoop(store, id, String(tracker.title), JSON.stringify(values).slice(0, 500), dueAt, done);
    return { record };
  }
  if (action === "tracker.entry.done") {
    const old = await ownRecord(store, identifier(p.entryId), "tracker_entry"), data = unpackLife(old).data, done = parse(z.boolean(), p.done);
    const record = await put(store, "tracker_entry", old.id, { ...data, done }, old, p.version);
    await lifeLoop(store, old.id, String(data.title), JSON.stringify(data.values), data.dueAt, done);
    return { record };
  }
  if (action === "reminder.save") {
    const parsed = parse(reminderSchema, p), { id, version, ...data } = parsed;
    if (data.channels.push || data.channels.email) {
      const { notificationChannels } = await import("./reminder-delivery");
      const configured = notificationChannels(), owner = await store.getDocument(root);
      const subscription = await store.getDocument(`${root}/settings/web-push`);
      if (data.channels.push && (!configured.pushConfigured || subscription?.data.enabled !== true)) throw new DocumentStoreError("Enable this account's push notifications in Settings first.", 400);
      if (data.channels.email && (!configured.emailConfigured || owner?.data.emailVerified !== true || !owner?.data.email)) throw new DocumentStoreError("Email reminders need a configured sender and your verified account email.", 400);
    }
    const instant = firstOccurrence(data);
    const old = id ? await ownRecord(store, id, "reminder") : undefined;
    if (old) {
      for await (const occurrence of store.allDocuments(`${root}/records`)) {
        if (occurrence.data.kind !== "reminder_occurrence") continue;
        const occurrenceData = unpackLife(occurrence).data;
        if (occurrenceData.reminderId !== old.id || occurrenceData.status !== "due") continue;
        await put(store, "reminder_occurrence", occurrence.id, { ...occurrenceData, status: "rescheduled" }, occurrence);
        await lifeLoop(store, occurrence.id, "", "", null, true);
      }
    }
    const record = await put(store, "reminder", id || seed, { ...data, generation: seed, status: "active", nextAt: instant.epochMilliseconds }, old, version);
    return { record, result: { understoodAt: instant.toString(), timeZone: data.timeZone, inApp: true, ordersPlaced: false } };
  }
  if (["reminder.done", "reminder.cancel", "reminder.snooze"].includes(action)) {
    const old = await ownRecord(store, identifier(p.reminderId), "reminder"), data = unpackLife(old).data;
    const occurrences = [];
    for await (const doc of store.allDocuments(`${root}/records`)) {
      if (doc.data.kind === "reminder_occurrence" && (doc.data.data as any)?.reminderId === old.id && (doc.data.data as any)?.status === "due") occurrences.push(doc);
    }
    for (const occurrence of occurrences) {
      await put(store, "reminder_occurrence", occurrence.id, { ...unpackLife(occurrence).data, status: "done" }, occurrence);
      await lifeLoop(store, occurrence.id, "", "", null, true);
    }
    const minutes = action === "reminder.snooze" ? parse(z.number().int().min(1).max(10080).default(10), p.minutes) : 0;
    const nextAt = action === "reminder.snooze" ? Math.max(Date.now(), occurrences.length ? 0 : data.nextAt || 0) + minutes * 60000 : action === "reminder.cancel" || data.repeat === "once" ? null
      : occurrences.length ? data.nextAt : nextOccurrence(data as any, Math.max(Date.now(), data.nextAt || 0));
    return { record: await put(store, "reminder", old.id, { ...data, nextAt,
      status: action === "reminder.cancel" ? "cancelled" : action === "reminder.done" && data.repeat === "once" ? "done" : "active" }, old) };
  }
  if (["tailoring.apply", "tailoring.reset", "tailoring.dismiss"].includes(action)) {
    const rootDoc = await store.getDocument(root), profile = (rootDoc?.data.profile || {}) as Record<string, unknown>;
    if (action === "tailoring.dismiss") {
      await store.patchDocument(root, { profile: { ...profile, tailoringInvitationDismissed: true } });
      return { result: { dismissed: true } };
    }
    if (action === "tailoring.reset") {
      await store.patchDocument(root, { profile: { ...profile, tailoredSetup: null, tailoringInvitationDismissed: true } });
      return { result: { reset: true, userDataDeleted: false } };
    }
    if (p.confirmed !== true) throw new DocumentStoreError("Review and confirm the tailored setup before applying it.", 400);
    const setup = cleanSetup(p.setup);
    const accepted = { ...setup, confirmedAt: Date.now() };
    await store.patchDocument(root, { profile: { ...profile, tailoredSetup: accepted, tailoringInvitationDismissed: true } });
    for (const list of setup.starterLists) {
      const id = stableId(uid, "starter-list", list.title.toLowerCase());
      if (!await store.getDocument(`${root}/records/${id}`)) await put(store, "list", id, parse(listSchema, { ...list, items: [], isEstimate: false, assumptions: [] }));
    }
    for (const tracker of setup.starterTrackers) {
      const id = stableId(uid, "starter-tracker", tracker.title.toLowerCase());
      if (!await store.getDocument(`${root}/records/${id}`)) await put(store, "tracker", id, parse(trackerSchema, { ...tracker, confirmed: true }));
    }
    return { result: { applied: true, setup: accepted } };
  }
  if (/^(inventory|routine|meal|situation|email|research)\./.test(action)) {
    const { extendedAction } = await import("./stage4/service");
    return extendedAction(store, action, p, seed);
  }
  throw new DocumentStoreError("This action is not supported.", 400);
}
export async function lifeCommand(uid: string, action: string, payload: unknown, requestId: string) {
  parse(z.string().min(8).max(120), requestId);
  return new DocumentStore(uid).transaction(async store => {
    const receiptId = stableId(uid, "command", requestId), receiptPath = `users/${uid}/events/${receiptId}`;
    const signature = stableId(action, JSON.stringify(payload)), previous = await store.getDocument(receiptPath);
    if (previous) {
      if (previous.data.signature !== signature) throw new DocumentStoreError("A retry identifier was reused for a different action.", 409);
      return { ...(previous.data.result as Record<string, unknown>), replayed: true };
    }
    const result = await executeLifeAction(store, action, payload, requestId);
    const receipt = { tool: action, callId: requestId, status: "done", at: Date.now(), summary: action.replaceAll(".", " "), actor: "user", linkedView: action.split(".")[0] + "s" };
    await store.createDocument(`users/${uid}/events`, { eventName: "life." + action, data: receipt, signature, result: { ...result, receipt }, createdAt: Date.now() }, receiptId);
    return { ...result, receipt };
  });
}
