import { DocumentStore, DocumentStoreError } from "../document-store";
import { inventoryAction } from "./inventory";
import { householdAction } from "./household";
import { situationAction } from "./situations";
import { mailAction } from "./mail";
import { researchAction } from "./research";

export async function extendedAction(store: DocumentStore, action: string, raw: unknown, seed: string) {
  const result = await inventoryAction(store, action, raw, seed) || await householdAction(store, action, raw, seed)
    || await situationAction(store, action, raw, seed) || await mailAction(store, action, raw, seed) || await researchAction(store, action, raw, seed);
  if (!result) throw new DocumentStoreError("That action is not supported.", 400);
  return result;
}
