import { Router } from "express";
import { pool } from "@workspace/db";
import { ChangeConversationBody, FindConversationsQueryParams } from "@workspace/api-zod";
import { DocumentStore, DocumentStoreError, validateDocumentId } from "../lib/document-store";
import { getExpressUser } from "../lib/request-session";

const router = Router();
export async function removeConversation(uid: string, id: string): Promise<void> {
  validateDocumentId(id);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [uid]);
    await client.query(`DELETE FROM user_documents WHERE user_id=$1 AND (
      (collection_path='conversations' AND doc_id=$2) OR collection_path=$3
      OR (collection_path='chatRequests' AND (data->>'conversationId'=$2 OR doc_id IN (
        SELECT substring(doc_id FROM 11) FROM user_documents WHERE user_id=$1 AND collection_path=$3 AND doc_id LIKE 'assistant-chat-%'
      ))))`, [uid, id, `conversations/${id}/messages`]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
router.get("/conversations", async (req, res): Promise<void> => {
  const parsed = FindConversationsQueryParams.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Invalid conversation search." }); return; }
  const { search = "", limit = 100, offset = 0 } = parsed.data;
  const uid = getExpressUser(req)!.uid;
  const result = await pool.query(`SELECT c.* FROM user_documents c
    WHERE c.user_id=$1 AND c.collection_path='conversations' AND
    ($2='' OR strpos(lower(coalesce(c.data->>'title','')),lower($2))>0 OR EXISTS (
      SELECT 1 FROM user_documents m WHERE m.user_id=$1
      AND m.collection_path='conversations/'||c.doc_id||'/messages'
      AND jsonb_to_tsvector('english'::regconfig,m.data,'["string"]'::jsonb) @@ plainto_tsquery('english',$2)))
    ORDER BY (c.data->'pinned'='true'::jsonb) DESC NULLS LAST,c.updated_at DESC,c.doc_id ASC LIMIT $3 OFFSET $4`,
  [uid, search, limit, offset]);
  res.set("Cache-Control", "private, no-store");
  res.json({ documents: result.rows.map(row => ({ id: row.doc_id, data: row.data, updateTime: String(row.version) })),
    nextOffset: result.rows.length === limit ? offset + result.rows.length : null });
});
router.patch("/conversations/:conversationId", async (req, res): Promise<void> => {
  const parsed = ChangeConversationBody.safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data).length) { res.status(400).json({ error: "Enter a title or pin preference." }); return; }
  const id = String(req.params.conversationId); validateDocumentId(id);
  const store = new DocumentStore(getExpressUser(req)!.uid);
  await store.transaction(async transaction => {
    const path = `users/${store.userId}/conversations/${id}`;
    if (!await transaction.getDocument(path)) throw new DocumentStoreError("Conversation not found.", 404);
    const title = parsed.data.title?.trim();
    if (title !== undefined && !title) throw new DocumentStoreError("A title is required.", 400);
    await transaction.patchDocument(path, { ...parsed.data, ...(title ? { title, titleManuallySet: true } : {}), updatedAt: Date.now() });
  });
  res.json({ ok: true });
});
router.delete("/conversations/:conversationId", async (req, res): Promise<void> => {
  await removeConversation(getExpressUser(req)!.uid, String(req.params.conversationId));
  res.json({ ok: true });
});
export default router;
