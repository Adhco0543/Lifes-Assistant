import { createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { DocumentStoreError } from "./document-store";

export const lifeKinds = ["list", "reminder", "reminder_occurrence", "tracker", "tracker_entry", "inventory", "inventory_adjustment", "routine", "routine_run", "meal_plan", "email_draft"] as const;
export const stableId = (...parts: string[]) => "life-" + createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 48);
const text = (max = 160) => z.string().trim().max(max).transform(value => Array.from(value).filter(character => {
  const code = character.charCodeAt(0);
  return [9, 10, 13].includes(code) || (code >= 32 && code !== 127);
}).join(""));
const id = z.string().regex(/^[A-Za-z0-9_@.:-]{1,120}$/);
const version = z.string().max(40).optional();
export const itemSchema = z.object({
  id: id.optional(), label: text(200).pipe(z.string().min(1)), quantity: z.number().min(0).max(1_000_000).nullable().default(null),
  unit: text(30).default(""), note: text(500).default(""), section: text(80).default("Other"),
  checked: z.boolean().default(false), order: z.number().int().min(0).max(10000).default(0),
}).strict();
export const listSchema = z.object({
  id: id.optional(), version, title: text().pipe(z.string().min(1)), category: z.enum(["grocery", "shopping", "materials", "other"]).default("other"),
  items: z.array(itemSchema).max(200).default([]), projectId: text(120).optional(), quoteId: text(120).optional(),
  isEstimate: z.boolean().default(false), assumptions: z.array(text(500)).max(12).default([]),
}).strict();
export const fieldSchema = z.object({
  id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/), label: text(80).pipe(z.string().min(1)),
  type: z.enum(["text", "number", "datetime", "boolean", "choice"]), choices: z.array(text(80)).max(20).optional(),
  required: z.boolean().default(false),
}).strict();
export const trackerSchema = z.object({
  id: id.optional(), version, title: text().pipe(z.string().min(1)), fields: z.array(fieldSchema).min(1).max(8),
  watchOpen: z.boolean().default(false), dueField: text(40).optional(), confirmed: z.literal(true),
}).strict().superRefine((value, context) => {
  if (new Set(value.fields.map(field => field.id)).size !== value.fields.length) context.addIssue({ code: "custom", message: "Field identifiers must be unique." });
  if (value.fields.some(field => field.type === "choice" && !field.choices?.length)) context.addIssue({ code: "custom", message: "Choice fields need choices." });
  if (value.dueField && !value.fields.some(field => field.id === value.dueField && field.type === "datetime")) context.addIssue({ code: "custom", message: "The due field must be a date/time field." });
});
export const reminderSchema = z.object({
  id: id.optional(), version, title: text(240).pipe(z.string().min(1)), localDateTime: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/),
  timeZone: text(80), repeat: z.enum(["once", "daily", "weekdays", "weekly", "monthly", "yearly"]).default("once"),
  weekDays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
  channels: z.object({ push: z.boolean().default(false), email: z.boolean().default(false) }).strict().default({ push: false, email: false }),
}).strict();
export const setupSchema = z.object({
  version: z.literal(1), roleText: text(1200), roleSummary: text(200), mode: z.enum(["everyday", "business", "mix"]),
  toolOrder: z.array(text(30)).max(24), hiddenTools: z.array(text(30)).max(24),
  examplePrompts: z.array(text(240)).min(4).max(6), starterLists: z.array(z.object({ title: text(), category: z.enum(["grocery", "shopping", "materials", "other"]) }).strict()).max(6),
  starterTrackers: z.array(z.object({ title: text(), fields: z.array(fieldSchema).min(1).max(8), watchOpen: z.boolean(), dueField: text(40).optional() }).strict()).max(4),
  radarFocus: z.array(text(120)).max(8), tone: z.enum(["concise", "balanced", "detailed"]), placeholderText: text(200),
}).strict();
export type Setup = z.infer<typeof setupSchema>;
export const toolIds = new Set(["radar", "chat", "tasks", "people", "memory", "brief", "search", "quotes", "email", "projects", "materials", "lists", "reminders", "trackers", "situations", "research", "inventory", "household", "appointments"]);
/** Household and appointments shortcuts are only offered while the unshipped preview flag is on. */
const previewToolIds = new Set(["household", "appointments"]);
const offeredTool = (tool: string) => toolIds.has(tool) && (process.env.BELLA_STAGE4_PREVIEW === "true" || !previewToolIds.has(tool));
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new DocumentStoreError("Please check the input: " + result.error.issues[0]?.message, 400);
  return result.data;
}
export function cleanSetup(value: unknown): Setup {
  const candidate = value && typeof value === "object" && !Array.isArray(value) ? { ...value } as Record<string, unknown> : value;
  if (candidate && typeof candidate === "object") delete (candidate as Record<string, unknown>).confirmedAt;
  const setup = parse(setupSchema, candidate);
  setup.toolOrder = [...new Set(setup.toolOrder.filter(offeredTool))];
  setup.hiddenTools = [...new Set(setup.hiddenTools.filter(tool => offeredTool(tool) && !["chat", "radar", "search"].includes(tool)))];
  for (const tracker of setup.starterTrackers) parse(trackerSchema, { ...tracker, confirmed: true });
  return setup;
}
export function zonedTime(localDateTime: string, timeZone: string): Temporal.ZonedDateTime {
  try {
    return Temporal.PlainDateTime.from(localDateTime).toZonedDateTime(timeZone, { disambiguation: "compatible" });
  } catch { throw new DocumentStoreError("Choose a valid local date, time and IANA time zone.", 400); }
}
export function nextOccurrence(reminder: { localDateTime: string; timeZone: string; repeat: string; weekDays?: number[] }, after: number): number | null {
  if (reminder.repeat === "once") return null;
  const anchor = zonedTime(reminder.localDateTime, reminder.timeZone);
  let day = Temporal.Instant.fromEpochMilliseconds(after).toZonedDateTimeISO(reminder.timeZone).toPlainDate();
  for (let index = 0; index < 3700; index++, day = day.add({ days: 1 })) {
    const candidate = day.toPlainDateTime(Temporal.PlainDateTime.from(reminder.localDateTime).toPlainTime()).toZonedDateTime(reminder.timeZone, { disambiguation: "compatible" });
    if (candidate.epochMilliseconds <= after) continue;
    const monthLast = day.daysInMonth;
    const matches = reminder.repeat === "daily" || (reminder.repeat === "weekdays" && day.dayOfWeek <= 5)
      || (reminder.repeat === "weekly" && (reminder.weekDays?.length ? reminder.weekDays : [anchor.dayOfWeek]).includes(day.dayOfWeek))
      || (reminder.repeat === "monthly" && day.day === Math.min(anchor.day, monthLast))
      || (reminder.repeat === "yearly" && day.month === anchor.month && day.day === Math.min(anchor.day, monthLast));
    if (matches) return candidate.epochMilliseconds;
  }
  throw new DocumentStoreError("The recurrence could not be calculated.", 400);
}
export function firstOccurrence(reminder: { localDateTime: string; timeZone: string; repeat: string; weekDays?: number[] }) {
  const anchor = zonedTime(reminder.localDateTime, reminder.timeZone);
  if ((reminder.repeat === "weekdays" && anchor.dayOfWeek > 5) ||
    (reminder.repeat === "weekly" && reminder.weekDays?.length && !reminder.weekDays.includes(anchor.dayOfWeek))) {
    return Temporal.Instant.fromEpochMilliseconds(nextOccurrence(reminder, anchor.epochMilliseconds - 1)!).toZonedDateTimeISO(reminder.timeZone);
  }
  return anchor;
}
export function validateEntry(fields: z.infer<typeof fieldSchema>[], values: Record<string, unknown>) {
  if (Object.keys(values).some(key => !fields.some(field => field.id === key))) throw new DocumentStoreError("An entry contains an unknown field.", 400);
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const value = values[field.id];
    if (value == null || value === "") {
      if (field.required) throw new DocumentStoreError(`${field.label} is required.`, 400);
      result[field.id] = null; continue;
    }
    if (field.type === "number") result[field.id] = parse(z.number().finite().min(-1e12).max(1e12), value);
    else if (field.type === "boolean") result[field.id] = parse(z.boolean(), value);
    else if (field.type === "choice") {
      if (!field.choices?.includes(String(value))) throw new DocumentStoreError(`Choose a valid ${field.label}.`, 400);
      result[field.id] = String(value);
    } else if (field.type === "datetime") {
      const string = parse(text(60), value);
      if (!Number.isFinite(Date.parse(string)) || !/(Z|[+-]\d\d:\d\d)$/.test(string)) throw new DocumentStoreError("Entry dates need a time zone offset.", 400);
      result[field.id] = string;
    } else result[field.id] = parse(text(1000), value);
  }
  return result;
}
