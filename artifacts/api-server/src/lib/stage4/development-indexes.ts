// Explicit development-only, idempotent index installation. Never run in a deployment.
if (process.env.NODE_ENV !== "development" || process.env.REPLIT_DEPLOYMENT) throw new Error("Workspace development only.");
const { pool } = await import("@workspace/db");
try {
  await pool.query("CREATE INDEX IF NOT EXISTS documents_life_due_owner ON user_documents(user_id,(data->>'kind'),(data->'data'->'nextAt'),doc_id)");
  await pool.query("CREATE INDEX IF NOT EXISTS documents_life_due_global ON user_documents((data->'data'->'nextAt'),user_id) WHERE collection_path='records' AND data->>'kind' IN ('reminder','routine') AND data->'data'->>'status'='active'");
  await pool.query("CREATE INDEX IF NOT EXISTS documents_life_pending ON user_documents(user_id,doc_id) WHERE collection_path='records' AND data->>'kind'='reminder_occurrence' AND data->'data'->>'status'='due' AND coalesce(data->'data'->>'externalComplete','false')<>'true'");
} finally { await pool.end(); }
export {};
