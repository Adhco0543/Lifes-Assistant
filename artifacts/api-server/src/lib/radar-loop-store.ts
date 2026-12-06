import { createHash } from "node:crypto";
import { DocumentStore } from "./document-store";

/** Preserve legacy IDs and manual state; new source-backed loops get stable IDs. */
export async function createSourceLoop(store: DocumentStore, data: Record<string, unknown>): Promise<string> {
  const source = typeof data.source === "string" ? data.source.slice(0, 100) : "";
  const sourceId = typeof data.sourceId === "string" ? data.sourceId.slice(0, 256) : "";
  const root = `users/${store.userId}`;
  const titleKey = (value: unknown) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!source || !sourceId) return store.createDocument(`${root}/openLoops`, data);
  return store.transaction(async transaction => {
    const existing = await transaction.query({ parentPath: root, collectionId: "openLoops", filters: [
      { field: "source", op: "EQUAL", value: source }, { field: "sourceId", op: "EQUAL", value: sourceId },
    ], limit: 200 });
    const same = source === "conversation" ? existing.find(loop => titleKey(loop.data.title) === titleKey(data.title)) : existing[0];
    if (same) return same.id;
    const key = `${source}:${sourceId}${source === "conversation" ? ":" + titleKey(data.title) : ""}`;
    const id = "workspace-" + createHash("sha256").update(key).digest("hex").slice(0, 40);
    if (await transaction.getDocument(`${root}/openLoops/${id}`)) return id;
    return transaction.createDocument(`${root}/openLoops`, {
      ...data, source, sourceId, userId: store.userId, createdAt: Date.now(), updatedAt: Date.now(),
    }, id);
  });
}
