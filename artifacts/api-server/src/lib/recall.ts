import { DocumentStore } from "./document-store";

/** Retrieval is SQL-owner-scoped; caller-supplied transcripts/memories are never authoritative. */
export async function retrieveRecall(userId: string, message: string, timeZone = "UTC") {
  const store = new DocumentStore(userId);
  const root = `users/${userId}`;
  const preferences = await store.getDocument(`${root}/drafts/assistant-preferences`);
  const paused = (preferences?.data.data as Record<string, unknown> | undefined)?.memoryEnabled === false;
  if (paused) return { paused: true, context: "", memories: [] as string[] };
  const { pool } = await import("@workspace/db");
  try { new Intl.DateTimeFormat("en", { timeZone }).format(); } catch { timeZone = "UTC"; }
  const query = message.slice(0, 1000).replace(/\b(what|did|we|talk|talked|discuss|discussed|about|yesterday|remember|recall|previous|conversation|chat|last|time)\b/gi, " ").trim();
  const asksYesterday = /\byesterday\b/i.test(message);
  const rows = await pool.query(
    `WITH search AS (SELECT plainto_tsquery('english',$2) AS q),
     candidates AS (
       SELECT d.*,ts_rank_cd(jsonb_to_tsvector('english',d.data,'["string"]'),s.q) AS rank,
         CASE WHEN jsonb_typeof(d.data->'timestamp')='number'
           THEN to_timestamp((d.data->>'timestamp')::double precision/1000) ELSE d.created_at END AS happened
       FROM user_documents d CROSS JOIN search s
       WHERE d.user_id=$1 AND (d.collection_path ~ '^conversations/[^/]+/messages$' OR
         (d.collection_path='records' AND coalesce(d.data->>'kind','') <> 'memory'))
       AND ($3::boolean OR numnode(s.q)=0 OR jsonb_to_tsvector('english',d.data,'["string"]') @@ s.q)
     )
     SELECT c.data,c.collection_path,c.doc_id,c.happened,
       (SELECT title.data->>'title' FROM user_documents title
         WHERE title.user_id=$1 AND title.collection_path='conversations'
         AND title.doc_id=split_part(c.collection_path,'/',2)) AS title
     FROM candidates c
     WHERE (NOT $3::boolean OR (c.happened AT TIME ZONE $4)::date =
       (now() AT TIME ZONE $4)::date-1)
     ORDER BY c.rank DESC,c.happened DESC LIMIT 18`, [userId, query, asksYesterday, timeZone]);
  const memories = await pool.query(
    `SELECT data,ts_rank_cd(jsonb_to_tsvector('english',data,'["string"]'),plainto_tsquery('english',$2)) AS rank
      FROM user_documents WHERE user_id=$1 AND collection_path='records' AND data->>'kind'='memory'
      ORDER BY rank DESC,updated_at DESC LIMIT 100`, [userId, query]);
  const memoryText = memories.rows.map(row => String(row.data.data?.text || "").trim().slice(0, 500)).filter(Boolean);
  const context = [
    "Partial, relevance-selected saved excerpts only; not complete recall. Retrieved " + rows.rows.length + " excerpts.",
    ...rows.rows.map(row => {
      const date = new Date(row.happened).toISOString().slice(0, 10);
      const title = String(row.title || row.data.kind || "Saved record").slice(0, 180);
      const content = row.collection_path === "records" ? JSON.stringify(row.data.data ?? row.data) : String(row.data.content || "");
      return `Saved conversation: ${title} (${date})\n[Partial excerpt] ${row.data.role || "record"}: ${content.slice(0, 1200)}`;
    }),
  ].join("\n\n").slice(0, 18_000);
  return { paused: false, context, memories: memoryText.slice(0, 24) };
}
