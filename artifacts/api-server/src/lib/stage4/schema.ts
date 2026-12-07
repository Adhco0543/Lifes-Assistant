import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { DocumentStore, DocumentStoreError, type StoredDocument } from "../document-store";
import { parse, stableId, zonedTime } from "../life-validation";
import { unpackLife } from "../life-service";

export const text = (max = 200) => z.string().trim().max(max).refine(value => !Array.from(value).some(c => c.charCodeAt(0) < 32 && !"\t\n\r".includes(c)), "Control characters are not allowed.");
export const id = z.string().regex(/^[A-Za-z0-9_@.:-]{1,120}$/);
export const version = z.string().max(40).optional();
export const email = z.string().max(254).refine(value => value === "" || /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value), "Enter one email address, without headers.");
export const zone = text(100).refine(value => { try { zonedTime("2026-01-01T12:00", value); return true; } catch { return false; } }, "Choose an IANA time zone.");
export const date = text(10).refine(value => { try { return Temporal.PlainDate.from(value).toString() === value; } catch { return false; } }, "Use a valid YYYY-MM-DD date.");
export const inventoryItem = z.object({
  id: id.optional(), label: text().pipe(z.string().min(1)), onHand: z.number().min(0).max(1e9), unit: text(30).default(""),
  reorderAt: z.number().min(0).max(1e9), orderAmount: z.number().positive().max(1e9).default(1),
  supplier: text().default(""), cost: z.number().min(0).max(1e9).nullable().default(null), location: text().default(""),
  /** Server-computed; accepted from saved records but recalculated on every save. */
  lowStockEpisode: z.number().int().min(0).max(1e9).optional(),
}).strict();
export const inventorySchema = z.object({ id: id.optional(), version, title: text().pipe(z.string().min(1)), items: z.array(inventoryItem).max(200) }).strict();
export const routineSchema = z.object({
  id: id.optional(), version, title: text().pipe(z.string().min(1)), timeZone: zone,
  localDateTime: text(16).regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/),
  repeat: z.enum(["daily", "weekdays", "weekly"]), weekDays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
  items: z.array(z.object({ id: id.optional(), label: text().pipe(z.string().min(1)), checked: z.boolean().default(false) }).strict()).min(1).max(100),
}).strict();
export const ingredientSchema = z.object({ label: text().pipe(z.string().min(1)), quantity: z.number().positive().max(1e6), unit: text(30).default(""), section: text(80).default("Pantry") }).strict();
export const mealSchema = z.object({
  id: id.optional(), version, weekStart: date,
  days: z.array(z.object({ day: date, meal: text(300).pipe(z.string().min(1)), servings: z.number().int().min(1).max(100), ingredients: z.array(ingredientSchema).max(40) }).strict()).min(1).max(7),
}).strict().refine(value => new Set(value.days.map(day => day.day)).size === value.days.length, "Each date can appear once.");
export const planItem = z.object({
  id, kind: z.enum(["task", "reminder", "list", "draft", "research"]), title: text().pipe(z.string().min(1)),
  localDateTime: text(16).nullable().default(null), items: z.array(text(200)).max(50).default([]),
  to: email.default(""), subject: text(200).default(""), body: text(6000).default(""), query: text(1000).default(""),
}).strict();
export const planSchema = z.object({
  title: text().pipe(z.string().min(1)), description: text(4000), timeZone: zone,
  professionalNotice: text(1000).default("Bella helps organize, not replace qualified professional advice."),
  questions: z.array(text(300)).max(3).default([]), items: z.array(planItem).min(1).max(40),
}).strict().refine(value => new Set(value.items.map(item => item.id)).size === value.items.length, "Plan item IDs must be unique.");
export const draftSchema = z.object({
  id: id.optional(), version, to: email.default(""), subject: text(200).refine(s => !/[\r\n]/.test(s), "Subject must be one line."),
  body: text(20000), tone: z.enum(["friendly", "professional", "brief", "firm", "warm"]).default("professional"),
  projectId: id.optional(),
}).strict();
export const stage4Kinds = ["inventory", "inventory_adjustment", "routine", "routine_run", "meal_plan", "email_draft"] as const;
export function needsOrder(item: { onHand: number; reorderAt: number }) { return item.onHand <= item.reorderAt; }
export async function save(store: DocumentStore, kind: string, recordId: string, data: Record<string, unknown>, old?: StoredDocument, expected?: string) {
  if (expected !== undefined && old?.updateTime !== expected) throw new DocumentStoreError("This item changed elsewhere. Refresh before applying your change.", 409);
  const path = `users/${store.userId}/records/${recordId}`, now = Date.now();
  if (old) await store.patchDocument(path, { kind, data, updatedAt: now }, old.updateTime);
  else await store.createDocument(`users/${store.userId}/records`, { kind, data, createdAt: now, updatedAt: now }, recordId);
  return unpackLife((await store.getDocument(path))!);
}
export const seedFor = (uid: string, seed: string, suffix = "") => stableId(uid, "stage4", seed, suffix);
export function uniqueIds<T extends { id?: string }>(items: T[], uid: string, seed: string) {
  const result = items.map((item, index) => ({ ...item, id: item.id || seedFor(uid, seed, String(index)) }));
  if (new Set(result.map(item => item.id)).size !== result.length) throw new DocumentStoreError("Item IDs must be unique.", 400);
  return result;
}
export function professionalNotice(description: string) {
  if (/chest pain|can.?t breathe|unconscious|suicid|gas leak|immediate danger|house.*fire|stroke symptoms/i.test(description)) return "If there is immediate danger, contact local emergency services now; do not wait for this plan. Bella is not an emergency or medical professional.";
  if (/law|legal|court|audit|tax|hospital|medical|baby|injur|safety|electric|pipe burst/i.test(description)) return "Bella can help organize practical steps, not provide medical, legal, tax or safety advice. Confirm urgent deadlines and decisions with a qualified local professional.";
  return "Review dates, estimates and contacts before accepting. Bella helps organize; she is not a qualified medical, legal, tax or safety professional.";
}
export { parse };
