import { z } from "zod";
import { DocumentStore, DocumentStoreError } from "../document-store";
import { ownRecord, unpackLife } from "../life-service";
import { draftSchema, id, parse, save, seedFor } from "./schema";

export function mailtoFor(input: { to: string; subject: string; body: string }) {
  const data = parse(draftSchema, { to: input.to, subject: input.subject, body: input.body });
  if (!data.to) throw new DocumentStoreError("Choose a recipient before handing off an email.", 400);
  const url = `mailto:${encodeURIComponent(data.to)}?subject=${encodeURIComponent(data.subject)}&body=${encodeURIComponent(data.body)}`;
  return { url: url.length <= 1800 ? url : null, copyText: `To: ${data.to}\nSubject: ${data.subject}\n\n${data.body}`, sent: false };
}
export async function mailAction(store: DocumentStore, action: string, raw: unknown, seed: string) {
  if (action === "email.save") {
    const { id: recordId, version: expected, ...data } = parse(draftSchema, raw);
    const old = recordId ? await ownRecord(store, recordId, "email_draft") : undefined;
    if (data.projectId) await ownRecord(store, data.projectId, "project");
    return { record: await save(store, "email_draft", recordId || seedFor(store.userId, seed), { ...data, status: "draft" }, old, expected),
      result: { sent: false, needsApproval: true } };
  }
  if (action === "email.handoff" || action === "email.mark_sent") {
    const p = parse(z.object({ draftId: id, confirmed: z.literal(true), method: z.enum(["mailto", "share", "copy"]).optional() }).strict(), raw);
    const old = await ownRecord(store, p.draftId, "email_draft"), data = unpackLife(old).data;
    if (!data.to || !data.body) throw new DocumentStoreError("Review a recipient and email body first.", 400);
    const handoff = mailtoFor(data as any), sent = action === "email.mark_sent";
    if (!sent && !p.method) throw new DocumentStoreError("Choose how to hand the draft to your mail app.", 400);
    // Every handoff method (mail link, share sheet, copy) is one state; the method is kept separately.
    const status = sent ? "marked_sent_by_user" : "handed_to_mail_app";
    return { record: await save(store, "email_draft", old.id, { ...data, status, handoffMethod: p.method || null, userReportedSent: sent,
      providerConfirmed: false, statusUpdatedAt: Date.now() }, old),
      result: { ...handoff, status, sent: false, userReportedSent: sent, providerConfirmed: false,
        notice: sent ? "You marked this sent. Bella cannot verify delivery from your mail app." : "Handed to your mail app or clipboard; not verified as sent." } };
  }
  return null;
}
