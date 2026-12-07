import { stage4PreviewEnabled } from "./flags";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { DocumentStore, DocumentStoreError } from "../document-store";
import { ownRecord, unpackLife, executeLifeAction } from "../life-service";
import { firstOccurrence, nextOccurrence } from "../life-validation";
import { id, mealSchema, parse, routineSchema, save, seedFor, uniqueIds, version } from "./schema";

export async function resetRoutine(store: DocumentStore, recordId: string, now: number) {
  const old = await ownRecord(store, recordId, "routine"), data = unpackLife(old).data;
  if (data.status !== "active" || data.nextAt > now) return old;
  const runId = seedFor(store.userId, old.id, String(data.nextAt));
  if (!await store.getDocument(`users/${store.userId}/records/${runId}`)) await save(store, "routine_run", runId, {
    routineId: old.id, title: data.title, missed: data.items.filter((item: any) => !item.checked).map((item: any) => item.label),
    endedAt: data.nextAt, timeZone: data.timeZone,
  });
  await save(store, "routine", old.id, { ...data, items: data.items.map((item: any) => ({ ...item, checked: false })), nextAt: nextOccurrence(data as any, now) }, old);
  return (await store.getDocument(old.path))!;
}
export async function sweepRoutines(uid: string, now = Date.now()) {
  if (!stage4PreviewEnabled()) return { reset: 0 };
  return new DocumentStore(uid).transaction(async store => {
    let reset = 0;
    for await (const doc of store.matchingLifeDocuments({ kind: "routine", status: "active", dueBefore: now })) {
      await resetRoutine(store, doc.id, now); reset++;
    }
    return { reset };
  });
}
export async function householdAction(store: DocumentStore, action: string, raw: unknown, seed: string) {
  const uid = store.userId;
  if (action === "routine.save") {
    const { id: recordId, version: expected, ...data } = parse(routineSchema, raw);
    const old = recordId ? await ownRecord(store, recordId, "routine") : undefined;
    const anchor = firstOccurrence(data).epochMilliseconds;
    const nextAt = anchor > Date.now() ? anchor : nextOccurrence(data, Date.now());
    return { record: await save(store, "routine", recordId || seedFor(uid, seed), { ...data, items: uniqueIds(data.items, uid, seed), status: "active", nextAt }, old, expected) };
  }
  if (action === "routine.check" || action === "routine.cancel") {
    const p = parse(z.object({ routineId: id, itemId: id.optional(), checked: z.boolean().optional(), version }).strict(), raw);
    const old = await resetRoutine(store, p.routineId, Date.now()), data = unpackLife(old).data;
    if (action === "routine.cancel") return { record: await save(store, "routine", old.id, { ...data, status: "cancelled" }, old, p.version) };
    parse(z.object({ itemId: id, checked: z.boolean() }), p);
    const items = data.items.map((item: any) => item.id === p.itemId ? { ...item, checked: p.checked } : item);
    if (!items.some((item: any) => item.id === p.itemId)) throw new DocumentStoreError("Routine item not found.", 404);
    return { record: await save(store, "routine", old.id, { ...data, items }, old, p.version) };
  }
  if (action === "meal.save") {
    const { id: recordId, version: expected, ...data } = parse(mealSchema, raw);
    const old = recordId ? await ownRecord(store, recordId, "meal_plan") : undefined;
    const start = Temporal.PlainDate.from(data.weekStart), end = start.add({ days: 6 });
    if (data.days.some(day => Temporal.PlainDate.compare(day.day, start) < 0 || Temporal.PlainDate.compare(day.day, end) > 0)) {
      const { DocumentStoreError } = await import("../document-store"); throw new DocumentStoreError("Meals must fall within the selected week.", 400);
    }
    return { record: await save(store, "meal_plan", recordId || seedFor(uid, seed), data, old, expected) };
  }
  if (action === "meal.groceries") {
    const p = parse(z.object({ mealPlanId: id }).strict(), raw), plan = unpackLife(await ownRecord(store, p.mealPlanId, "meal_plan")).data;
    const grouped = new Map<string, any>();
    for (const day of plan.days) for (const ingredient of day.ingredients) {
      const key = `${ingredient.label.toLowerCase()}\0${ingredient.unit.toLowerCase()}`, previous = grouped.get(key);
      grouped.set(key, { ...ingredient, quantity: Math.round(((previous?.quantity || 0) + ingredient.quantity) * 1e6) / 1e6 });
    }
    return executeLifeAction(store, "list.save", { title: `Groceries: week of ${plan.weekStart}`, category: "grocery", isEstimate: true,
      assumptions: ["Ingredient quantities follow the selected meals and servings. Check portions, allergies and pantry stock before buying."],
      items: [...grouped.values()].map(item => ({ ...item, note: "Meal-plan estimate; check what you already have." })) }, seed);
  }
  return null;
}
