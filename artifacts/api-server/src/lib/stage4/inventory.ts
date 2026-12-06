import { z } from "zod";
import { DocumentStore, DocumentStoreError } from "../document-store";
import { ownRecord, unpackLife, lifeLoop, executeLifeAction } from "../life-service";
import { draftSchema, inventorySchema, id, needsOrder, parse, save, seedFor, text, uniqueIds, version } from "./schema";

function stockEpisode(item: any, previous?: any) {
  const wasLow = previous ? needsOrder(previous) : false, isLow = needsOrder(item);
  const previousEpisode = Number.isInteger(previous?.lowStockEpisode) ? previous.lowStockEpisode : 0;
  return { ...item, lowStockEpisode: isLow && !wasLow ? previousEpisode + 1 : previousEpisode || (isLow ? 1 : 0) };
}
async function refreshLowStock(store: DocumentStore, inventoryId: string, items: any[]) {
  for (const item of items) await lifeLoop(store, `stock-${inventoryId}-${item.id}-${item.lowStockEpisode || 0}`, `${item.label}: ${item.onHand} ${item.unit} left`,
    `Reorder at ${item.reorderAt}. Usual order ${item.orderAmount} ${item.unit}. Supplier: ${item.supplier || "not recorded"}. No order has been placed.`,
    null, !needsOrder(item), "inventory");
}
export async function inventoryAction(store: DocumentStore, action: string, raw: unknown, seed: string) {
  const root = `users/${store.userId}`, uid = store.userId;
  if (action === "inventory.save") {
    const { id: recordId, version: expected, ...data } = parse(inventorySchema, raw);
    const old = recordId ? await ownRecord(store, recordId, "inventory") : undefined;
    const rawItems = uniqueIds(data.items, uid, seed), previous = old ? unpackLife(old).data.items as any[] : [];
    const items = rawItems.map(item => stockEpisode(item, previous.find(prior => prior.id === item.id)));
    const record = await save(store, "inventory", recordId || seedFor(uid, seed), { ...data, items }, old, expected);
    for (const removed of previous.filter(item => !items.some(current => current.id === item.id))) await lifeLoop(store, `stock-${record.id}-${removed.id}-${removed.lowStockEpisode || 0}`, "", "", null, true, "inventory");
    for (const item of items) {
      const prior = previous.find(candidate => candidate.id === item.id);
      if (prior && prior.onHand !== item.onHand) {
        await save(store, "inventory_adjustment", seedFor(uid, seed, `count-${item.id}`), {
          inventoryId: record.id, itemId: item.id, label: item.label, before: prior.onHand, after: item.onHand,
          delta: item.onHand - prior.onHand, reason: "Count edited in inventory", adjustedAt: Date.now(),
        });
      }
    }
    await refreshLowStock(store, record.id, items);
    return { record };
  }
  if (action === "inventory.adjust") {
    const p = parse(z.object({ inventoryId: id, itemId: id, delta: z.number().finite().min(-1e9).max(1e9).optional(), amount: z.number().min(0).max(1e9).optional(), reason: text(500), version }).strict()
      .refine(value => (value.delta === undefined) !== (value.amount === undefined), "Choose a change or an exact count, not both."), raw);
    const old = await ownRecord(store, p.inventoryId, "inventory"), data = unpackLife(old).data;
    const index = data.items.findIndex((item: any) => item.id === p.itemId);
    if (index < 0) throw new DocumentStoreError("Read the saved inventory item before adjusting it.", 404);
    const before = data.items[index].onHand, after = p.amount ?? Math.round((before + p.delta!) * 1e6) / 1e6;
    if (after < 0 || after > 1e9) throw new DocumentStoreError("That adjustment would make stock invalid. Check the physical count and set the exact amount.", 400);
    const historyId = seedFor(uid, seed, "adjustment");
    if (await store.getDocument(`${root}/records/${historyId}`)) return { record: unpackLife(old), result: { replayed: true } };
    const items = data.items.map((item: any, i: number) => i === index ? stockEpisode({ ...item, onHand: after }, item) : item);
    const record = await save(store, "inventory", old.id, { ...data, items }, old, p.delta !== undefined ? undefined : p.version);
    await save(store, "inventory_adjustment", historyId, { inventoryId: old.id, itemId: p.itemId, label: items[index].label, before, after, delta: after - before, reason: p.reason, adjustedAt: Date.now() });
    await refreshLowStock(store, old.id, [items[index]]);
    return { record, result: { before, after, needsOrdering: needsOrder(items[index]) } };
  }
  if (action === "inventory.order_list" || action === "inventory.order_email") {
    const p = parse(z.object({ inventoryId: id, supplier: text().optional(), to: z.string().optional() }).strict(), raw);
    const inventory = unpackLife(await ownRecord(store, p.inventoryId, "inventory")).data;
    const items = inventory.items.filter((item: any) => needsOrder(item) && (!p.supplier || item.supplier === p.supplier));
    if (!items.length) throw new DocumentStoreError("No matching items need ordering at the current counts.", 400);
    if (action === "inventory.order_list") return executeLifeAction(store, "list.save", { title: `Order list: ${inventory.title}`.slice(0, 160), category: "shopping",
      items: items.map((item: any) => ({ label: item.label, quantity: item.orderAmount, unit: item.unit, section: item.supplier || "Supplier not recorded", note: `On hand ${item.onHand}; reorder at ${item.reorderAt}. Confirm quantities and current price before buying.` })) }, seed);
    const draft = parse(draftSchema, { to: p.to || "", subject: `Order request: ${inventory.title}`.slice(0, 200), tone: "professional",
      body: `Hello ${p.supplier || "supplier"},\n\nPlease confirm availability and current pricing for:\n${items.map((item: any) => `- ${item.orderAmount} ${item.unit} ${item.label}`).join("\n")}\n\nThis is a draft for review, not an order confirmation.\nThank you.` });
    return { record: await save(store, "email_draft", seedFor(uid, seed, "email"), { ...draft, status: "draft" }), result: { sent: false, needsApproval: true } };
  }
  return null;
}
