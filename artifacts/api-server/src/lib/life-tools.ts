import type { ToolDefinition, CleanArgs } from "../imported/lib/tools/registry";
import type { DocumentStore } from "./document-store";
import { DocumentStoreError } from "./document-store";
import { executeLifeAction, unpackLife } from "./life-service";
import { trackerSchema, stableId, parse, validateEntry } from "./life-validation";

const string = { type: "string" }, nullableString = { type: ["string", "null"] };
const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const item = object({ id: nullableString, label: string, quantity: { type: ["number", "null"] }, unit: string, note: string, section: string, checked: { type: "boolean" }, order: { type: "integer" } });
const field = object({ id: string, label: string, type: { type: "string", enum: ["text", "number", "datetime", "boolean", "choice"] }, choices: { type: "array", items: string }, required: { type: "boolean" } });
function definition(name: string, description: string, properties: Record<string, unknown>, read = false): ToolDefinition {
  return { name, description, parameters: object(properties), actionClass: read ? "read" : "workspace", receiptLabel: description.split(".")[0] } as ToolDefinition;
}
export const LIFE_TOOLS: ToolDefinition[] = [
  definition("manage_list", "Save a list or update its items. Never order or pay. Read existing lists first; use their ids to avoid duplicate lists. Calculated materials MUST have isEstimate=true and specific assumptions (spans, spacing, waste, code limitations); never certify structural safety. Prices, if discussed, are approximate and require web citations. Item ids null for new items.", {
    operation: { type: "string", enum: ["create", "add_items", "update_item", "remove_item", "clear_checked"] }, listId: nullableString, title: string,
    category: { type: "string", enum: ["grocery", "shopping", "materials", "other"] }, items: { type: "array", items: item }, isEstimate: { type: "boolean" }, assumptions: { type: "array", items: string },
  }),
  definition("read_list", "Read a saved list, unchecked items and assumptions, or find a list by title. Never invent saved contents.", { listId: nullableString, title: string }, true),
  definition("set_reminder", "Set an IN-APP reminder. Echo the exact understood date/time AND IANA time zone from the result. Ask if time is ambiguous; morning may mean 09:00 only if clearly repeated back. Notifications/email require separate explicit user setup; never claim those channels delivered. ISO weekdays Monday1..Sunday7.", {
    title: string, localDateTime: string, timeZone: string, repeat: { type: "string", enum: ["once", "daily", "weekdays", "weekly", "monthly", "yearly"] }, weekDays: { type: "array", items: { type: "integer" } },
  }),
  definition("change_reminder", "Change, cancel, snooze or mark a saved reminder done. Read ids first. Echo the exact understood time for changes.", {
    reminderId: string, operation: { type: "string", enum: ["change", "cancel", "snooze", "done"] }, title: string, localDateTime: string, timeZone: string,
    repeat: { type: "string", enum: ["once", "daily", "weekdays", "weekly", "monthly", "yearly"] }, weekDays: { type: "array", items: { type: "integer" } }, minutes: { type: "integer" },
  }),
  definition("list_reminders", "Read saved reminders and due in-app occurrences.", {}, true),
  definition("propose_tracker", "PROPOSE a custom tracker with up to8fields for HUMAN REVIEW. This does NOT create the tracker. Direct the person to Trackers to review and confirm. Never say created before confirmation. Do not suggest medical doses/treatment.", {
    title: string, fields: { type: "array", items: field }, watchOpen: { type: "boolean" }, dueField: nullableString,
  }),
  definition("find_tracker_entries", "Find a user's confirmed trackers, their field definitions, and matching entries. Read before logging; never invent tracker or field ids.", { trackerId: nullableString, query: string }, true),
  definition("log_tracker_entry", "Add or update an entry in a confirmed tracker, with a receipt. Read fields first; values are strings (numbers parse as numbers, booleans exactly true/false, datetime MUST have a UTC/zone offset). Does not create a tracker.", {
    trackerId: string, entryId: nullableString, values: { type: "array", items: object({ fieldId: string, value: string }) }, done: { type: "boolean" },
  }),
];
export function cleanLifeTool(name: string, raw: unknown): { ok: true; args: CleanArgs } | { ok: false; error: string } | null {
  if (!LIFE_TOOLS.some(tool => tool.name === name)) return null;
  try {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || Buffer.byteLength(JSON.stringify(raw)) > 120_000) throw new Error();
    return { ok: true, args: JSON.parse(JSON.stringify(raw)) };
  } catch { return { ok: false, error: "Please use a smaller, valid workspace action." }; }
}
export async function runLifeTool(store: DocumentStore, name: string, args: CleanArgs, callId: string) {
  if (!LIFE_TOOLS.some(tool => tool.name === name)) return null;
  const records = [];
  for await (const record of store.allDocuments(`users/${store.userId}/records`)) {
    if (["list", "reminder", "reminder_occurrence", "tracker", "tracker_entry"].includes(String(record.data.kind))) records.push(unpackLife(record));
  }
  const result = (value: Record<string, unknown>, view: string, summary: string, recordId?: string) => ({ summary, result: value, linkedView: view, recordId, eventName: "life." + name });
  if (name === "read_list") {
    const lists = records.filter(record => record.kind === "list" && (args.listId ? record.id === args.listId : !args.title || record.data.title.toLowerCase().includes(String(args.title).toLowerCase())));
    return result({ lists: lists.slice(0, 20), partial: lists.length > 20 }, "lists", "Read saved lists");
  }
  if (name === "list_reminders") return result({ reminders: records.filter(record => record.kind === "reminder").slice(0, 100), due: records.filter(record => record.kind === "reminder_occurrence" && record.data.status === "due").slice(0, 100) }, "reminders", "Read saved reminders");
  if (name === "find_tracker_entries") {
    const trackers = records.filter(record => record.kind === "tracker" && (!args.trackerId || record.id === args.trackerId));
    const entries = records.filter(record => record.kind === "tracker_entry" && (!args.trackerId || record.data.trackerId === args.trackerId) && (!args.query || JSON.stringify(record.data).toLowerCase().includes(String(args.query).toLowerCase())));
    return result({ trackers: trackers.slice(0, 30), entries: entries.slice(0, 50), partial: entries.length > 50 }, "trackers", "Read trackers and entries");
  }
  if (name === "propose_tracker") {
    const tracker = parse(trackerSchema, { ...args, dueField: args.dueField || undefined, confirmed: true });
    const id = stableId(store.userId, callId, "tracker-proposal");
    await store.patchDocument(`users/${store.userId}/drafts/${id}`, { kind: "tracker-proposal", data: tracker, createdAt: Date.now() });
    return result({ proposed: true, created: false, needsConfirmation: true, proposalId: id, tracker }, "trackers", "Tracker proposed — review and confirm in Trackers");
  }
  let action: string, payload: Record<string, unknown>;
  if (name === "manage_list") {
    const operation = String(args.operation), items = Array.isArray(args.items) ? args.items.map(raw => {
      if (!raw || typeof raw !== "object") throw new DocumentStoreError("Invalid list item.", 400);
      const value = raw as Record<string, unknown>; return { ...value, id: value.id || undefined };
    }) : [];
    if (operation === "create") {
      action = "list.save"; payload = { title: args.title, category: args.category, items, isEstimate: args.category === "materials" ? true : args.isEstimate, assumptions: args.assumptions };
    } else {
      const list = records.find(record => record.id === args.listId && record.kind === "list");
      if (!list) throw new DocumentStoreError("Read the saved list before changing it.", 404);
      if (operation === "add_items" || operation === "update_item") {
        let current = list.data.items as any[];
        for (const [index, item] of items.entries()) {
          if (operation === "update_item" && !item.id) throw new DocumentStoreError("An existing item id is required.", 400);
          const itemId = item.id || stableId(store.userId, callId, String(index)), previous = current.findIndex(entry => entry.id === itemId);
          current = [...current]; if (previous < 0) current.push({ ...item, id: itemId }); else current[previous] = { ...item, id: itemId };
        }
        action = "list.save"; payload = { ...list.data, id: list.id, version: list.version, items: current };
      } else if (operation === "remove_item") { action = "list.item.remove"; payload = { listId: list.id, version: list.version, itemId: items[0]?.id }; }
      else if (operation === "clear_checked") { action = "list.clearChecked"; payload = { listId: list.id, version: list.version }; }
      else throw new DocumentStoreError("Invalid list operation.", 400);
    }
  } else if (name === "set_reminder") {
    action = "reminder.save"; payload = { ...args, channels: { push: false, email: false } };
  } else if (name === "change_reminder") {
    const reminder = records.find(record => record.id === args.reminderId && record.kind === "reminder");
    if (!reminder) throw new DocumentStoreError("Read the saved reminder before changing it.", 404);
    action = "reminder." + (args.operation === "change" ? "save" : String(args.operation));
    payload = args.operation === "change" ? { id: reminder.id, version: reminder.version, title: args.title || reminder.data.title,
      localDateTime: args.localDateTime || reminder.data.localDateTime, timeZone: args.timeZone || reminder.data.timeZone,
      repeat: args.repeat, weekDays: args.weekDays, channels: reminder.data.channels } : { reminderId: reminder.id, minutes: args.minutes };
  } else {
    const tracker = records.find(record => record.id === args.trackerId && record.kind === "tracker");
    if (!tracker || !Array.isArray(args.values) || args.values.length > 8) throw new DocumentStoreError("Choose a confirmed tracker and valid values.", 400);
    const values: Record<string, unknown> = {};
    for (const entry of args.values as Array<{ fieldId: string; value: string }>) {
      const field = (tracker.data.fields as any[]).find(value => value.id === entry.fieldId);
      if (!field) throw new DocumentStoreError("Unknown tracker field.", 400);
      values[field.id] = field.type === "number" ? Number(entry.value) : field.type === "boolean" ? entry.value === "true" ? true : entry.value === "false" ? false : entry.value : entry.value;
    }
    validateEntry(tracker.data.fields, values);
    const old = args.entryId ? records.find(record => record.id === args.entryId && record.kind === "tracker_entry") : undefined;
    action = "tracker.entry.save"; payload = { ...(args.entryId ? { id: args.entryId, version: old?.version } : {}), trackerId: tracker.id, values, done: args.done };
  }
  const executed = await executeLifeAction(store, action, payload, callId);
  return result(executed, action.startsWith("list") ? "lists" : action.startsWith("tracker") ? "trackers" : "reminders", "Saved " + action.replaceAll(".", " "), executed.record?.id);
}
