import { z } from "zod";
import { DocumentStore, DocumentStoreError } from "../document-store";
import { executeLifeAction, lifeLoop, ownRecord, unpackLife } from "../life-service";
import { id, parse, planSchema, professionalNotice, save, seedFor, zone } from "./schema";

export async function situationAction(store: DocumentStore, action: string, raw: unknown, _seed: string) {
  const uid = store.userId, root = `users/${uid}`;
  if (action === "situation.accept") {
    const p = parse(z.object({ proposalId: id, proposal: planSchema, selectedIds: z.array(id).min(1).max(40), confirmed: z.literal(true) }).strict(), raw);
    const draftPath = `${root}/drafts/${p.proposalId}`, draft = await store.getDocument(draftPath);
    if (draft?.data.kind !== "situation-proposal") throw new DocumentStoreError("Read a saved situation proposal before accepting it.", 404);
    if (draft.data.applied) return { result: { ...draft.data.applied as Record<string, unknown>, replayed: true } };
    const plan = p.proposal;
    for (const selected of p.selectedIds) if (!plan.items.some(item => item.id === selected)) throw new DocumentStoreError("A selected plan item is missing.", 400);
    const projectId = seedFor(uid, p.proposalId, "situation"), planItems = [];
    const selected = new Set(p.selectedIds);
    for (const item of plan.items.filter(item => selected.has(item.id))) {
      const itemSeed = seedFor(uid, p.proposalId, item.id), recordId = seedFor(uid, itemSeed);
      let linkedId = recordId;
      if (item.kind === "task" || item.kind === "research") {
        await save(store, "task", recordId, { title: item.kind === "research" ? `Look up: ${item.title}` : item.title,
          description: item.kind === "research" ? item.query : item.body, dueDate: item.localDateTime?.slice(0, 10) || "", completed: false,
          status: "open", priority: "medium", projectId, projectName: plan.title, situationId: projectId });
      } else if (item.kind === "list") {
        const result = await executeLifeAction(store, "list.save", { title: item.title, category: "other", projectId,
          items: item.items.map(label => ({ label })) }, itemSeed);
        linkedId = (result as any).record.id;
      } else if (item.kind === "reminder") {
        if (!item.localDateTime) throw new DocumentStoreError("Choose an exact local date/time for each selected reminder.", 400);
        const result = await executeLifeAction(store, "reminder.save", { title: item.title, localDateTime: item.localDateTime, timeZone: plan.timeZone,
          repeat: "once", weekDays: [], channels: { push: false, email: false } }, itemSeed);
        linkedId = (result as any).record.id;
      } else {
        const { draftSchema } = await import("./schema");
        const email = parse(draftSchema, { to: item.to, subject: item.subject || item.title, body: item.body, projectId, tone: "professional" });
        await save(store, "email_draft", recordId, { ...email, status: "draft" });
      }
      planItems.push({ id: item.id, kind: item.kind, recordId: linkedId, title: item.title });
      await store.createDocument(`${root}/events`, { eventName: "situation.item_created",
        data: { actor: "user", status: "done", summary: `Created reviewed ${item.kind}: ${item.title}`, tool: `situation.${item.kind}`, recordId: linkedId, linkedView: "situations" }, createdAt: Date.now() },
      seedFor(uid, p.proposalId, `receipt-${item.id}`));
    }
    const record = await save(store, "project", projectId, { name: plan.title, title: plan.title, description: plan.description, isSituation: true, status: "active",
      timeZone: parse(zone, plan.timeZone), professionalNotice: professionalNotice(plan.description), planItems, acceptedAt: Date.now() });
    await lifeLoop(store, projectId, plan.title, `Situation with ${planItems.length} reviewed items. Open Situations for next and overdue steps.`, null, false, "situations");
    const applied = { projectId, created: planItems.length, sent: false };
    await store.patchDocument(draftPath, { applied, confirmedAt: Date.now() }, draft.updateTime);
    return { record, result: applied };
  }
  if (action === "situation.close") {
    const p = parse(z.object({ projectId: id, confirmed: z.literal(true) }).strict(), raw);
    const old = await ownRecord(store, p.projectId, "project"), data = unpackLife(old).data;
    if (!data.isSituation) throw new DocumentStoreError("That project is not a situation.", 400);
    const record = await save(store, "project", old.id, { ...data, status: "completed", closedAt: Date.now() }, old);
    await lifeLoop(store, old.id, "", "", null, true, "situations");
    return { record };
  }
  if (action === "situation.task_done") {
    const p = parse(z.object({ taskId: id, done: z.boolean() }).strict(), raw);
    const old = await ownRecord(store, p.taskId, "task"), data = unpackLife(old).data;
    return { record: await save(store, "task", old.id, { ...data, completed: p.done, status: p.done ? "done" : "open" }, old) };
  }
  return null;
}
