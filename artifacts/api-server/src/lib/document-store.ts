import { randomUUID } from "node:crypto";

export type DocumentValue = string | number | boolean | null | DocumentValue[] | { [key: string]: DocumentValue };
export interface StoredDocument {
  id: string;
  path: string;
  data: Record<string, DocumentValue>;
  /** Opaque version string; never a client-provided timestamp. */
  updateTime: string;
}
export interface DocumentQuery {
  parentPath: string;
  collectionId: string;
  filters?: Array<{ field: string; op: "EQUAL" | "GREATER_THAN_OR_EQUAL" | "LESS_THAN"; value: unknown }>;
  orderBy?: { field: string; direction: "ASCENDING" | "DESCENDING" };
  limit?: number;
  offset?: number;
}
type Row = { user_id: string; collection_path: string; doc_id: string; data: Record<string, DocumentValue>; version: number };
type QueryResult = { rows: Row[]; rowCount: number | null };
export type Queryable = { query: (sql: string, parameters?: unknown[]) => Promise<QueryResult> };

export class DocumentStoreError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = "DocumentStoreError";
  }
}
const COLLECTIONS = new Set([
  "conversations", "records", "events", "drafts", "settings", "continuity",
  "openLoops", "sync", "chatRequests", "profile",
]);
export const MAX_DOCUMENT_BYTES = 524_288;
const ID = /^[A-Za-z0-9_@.:-]{1,256}$/;
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export function validateDocumentId(value: string): void {
  if (!ID.test(value) || value === "." || value === "..") {
    throw new DocumentStoreError("Invalid document identifier.", 400);
  }
}
export function validateCollectionPath(path: string): void {
  if (!COLLECTIONS.has(path) && !/^conversations\/[A-Za-z0-9_@.:-]{1,256}\/messages$/.test(path)) {
    throw new DocumentStoreError("This collection is not available.", 400);
  }
  for (const part of path.split("/")) validateDocumentId(part);
}
/** Retain the old value limits, reject pathological nesting and bound total size. */
export function normalizeDocument(data: Record<string, unknown>): Record<string, DocumentValue> {
  function normalize(value: unknown, depth: number, field = ""): DocumentValue {
    if (depth > 20) throw new DocumentStoreError("Document nesting limit exceeded.", 400);
    if (value == null) return null;
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
    if (typeof value === "string") return value.slice(0, ["content", "message", "output_text", "arguments"].includes(field) ? 100_000 : 20_000);
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (Array.isArray(value)) return value.slice(0, 200).map(item => normalize(item, depth + 1));
    if (typeof value === "object") {
      const result: Record<string, DocumentValue> = Object.create(null);
      for (const [key, item] of Object.entries(value)) {
        if (["__proto__", "prototype", "constructor"].includes(key)) throw new DocumentStoreError("Invalid document key.", 400);
        if (key.length > 256) throw new DocumentStoreError("Document key is too long.", 400);
        if (item !== undefined) result[key] = normalize(item, depth + 1, key);
      }
      return result;
    }
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new DocumentStoreError("A document object is required.", 400);
  const clean = normalize(data, 0) as Record<string, DocumentValue>;
  if (Buffer.byteLength(JSON.stringify(clean)) > MAX_DOCUMENT_BYTES) throw new DocumentStoreError("Document exceeds 512 KiB.", 413);
  return clean;
}

/** A Firestore-shaped store that cannot address anyone except its bound user. */
export class DocumentStore {
  readonly userId: string;
  private readonly connection?: Queryable;
  constructor(userId: string, connection?: Queryable) {
    validateDocumentId(userId);
    this.userId = userId;
    this.connection = connection;
  }

  private async queryDb(sql: string, parameters: unknown[]): Promise<QueryResult> {
    const connection = this.connection ?? (await import("@workspace/db")).pool;
    try {
      return await connection.query(sql, parameters) as QueryResult;
    } catch (error) {
      const failure = error as { code?: string; constraint?: string };
      if (failure.code === "23514" && failure.constraint === "document_size_limit") {
        // A merge can exceed the cap even when its individual patch is small.
        // Do not expose PostgreSQL's failing-row detail in logs or API errors.
        throw new DocumentStoreError("Document exceeds 512 KiB.", 413);
      }
      throw error;
    }
  }

  private relative(path: string, collection = false): string {
    const prefix = `users/${this.userId}`;
    if (path === prefix && !collection) return "profile/root";
    if (!path.startsWith(prefix + "/")) throw new DocumentStoreError("Document belongs to a different user.", 403);
    const relative = path.slice(prefix.length + 1);
    if (collection) validateCollectionPath(relative);
    else {
      const parts = relative.split("/");
      validateDocumentId(parts.pop() || "");
      validateCollectionPath(parts.join("/"));
    }
    return relative;
  }

  private document(row: Row): StoredDocument {
    const suffix = row.collection_path === "profile" && row.doc_id === "root"
      ? "" : `/${row.collection_path}/${row.doc_id}`;
    return { id: row.doc_id, path: `users/${this.userId}${suffix}`, data: row.data, updateTime: String(row.version) };
  }

  async getDocument(path: string): Promise<StoredDocument | null> {
    const parts = this.relative(path).split("/");
    const id = parts.pop()!;
    const result = await this.queryDb(
      "SELECT * FROM user_documents WHERE user_id=$1 AND collection_path=$2 AND doc_id=$3",
      [this.userId, parts.join("/"), id],
    );
    return result.rows[0] ? this.document(result.rows[0]) : null;
  }

  async createDocument(collectionPath: string, data: Record<string, unknown>, documentId: string = randomUUID()): Promise<string> {
    if (!this.connection) return this.transaction(store => store.createDocument(collectionPath, data, documentId));
    const collection = this.relative(collectionPath, true);
    validateDocumentId(documentId);
    const clean = normalizeDocument(data);
    if ("userId" in clean) clean.userId = this.userId;
    const result = await this.queryDb(
      `INSERT INTO user_documents(user_id,collection_path,doc_id,data) VALUES($1,$2,$3,$4::jsonb)
       ON CONFLICT DO NOTHING RETURNING *`,
      [this.userId, collection, documentId, JSON.stringify(clean)],
    );
    if (!result.rowCount) throw new DocumentStoreError("Document already exists.", 409);
    return documentId;
  }

  /** Merge patch, atomically compare-and-swap when a precondition is supplied. */
  async patchDocument(path: string, data: Record<string, unknown>, updateTime?: string): Promise<void> {
    if (!this.connection) return this.transaction(store => store.patchDocument(path, data, updateTime));
    const parts = this.relative(path).split("/");
    const id = parts.pop()!;
    const clean = normalizeDocument(data);
    if ("userId" in clean) clean.userId = this.userId;
    if (updateTime !== undefined && !/^[1-9]\d{0,14}$/.test(updateTime)) {
      throw new DocumentStoreError("Invalid document version.", 400);
    }
    const values = [this.userId, parts.join("/"), id, JSON.stringify(clean)];
    const result = updateTime !== undefined
      ? await this.queryDb(
          `UPDATE user_documents SET data=data || $4::jsonb,version=version+1,updated_at=now()
           WHERE user_id=$1 AND collection_path=$2 AND doc_id=$3 AND version=$5 RETURNING *`,
          [...values, Number(updateTime)],
        )
      : await this.queryDb(
          `INSERT INTO user_documents(user_id,collection_path,doc_id,data) VALUES($1,$2,$3,$4::jsonb)
           ON CONFLICT(user_id,collection_path,doc_id) DO UPDATE
           SET data=user_documents.data || EXCLUDED.data,version=user_documents.version+1,updated_at=now() RETURNING *`,
          values,
        );
    if (!result.rowCount) throw new DocumentStoreError("Document changed. Refresh before retrying.", 409);
  }

  async deleteDocument(path: string): Promise<void> {
    if (!this.connection) return this.transaction(store => store.deleteDocument(path));
    const parts = this.relative(path).split("/");
    const id = parts.pop()!;
    await this.queryDb("DELETE FROM user_documents WHERE user_id=$1 AND collection_path=$2 AND doc_id=$3",
      [this.userId, parts.join("/"), id]);
  }

  async query(options: DocumentQuery): Promise<StoredDocument[]> {
    const collection = this.relative(`${options.parentPath}/${options.collectionId}`, true);
    const parameters: unknown[] = [this.userId, collection];
    const predicates = ["user_id=$1", "collection_path=$2"];
    if ((options.filters?.length ?? 0) > 10) throw new DocumentStoreError("Too many filters.", 400);
    for (const filter of options.filters ?? []) {
      if (!FIELD.test(filter.field)) throw new DocumentStoreError("Invalid query field.", 400);
      const operator = { EQUAL: "=", GREATER_THAN_OR_EQUAL: ">=", LESS_THAN: "<" }[filter.op];
      if (typeof operator !== "string") throw new DocumentStoreError("Invalid query operator.", 400);
      parameters.push(filter.field, JSON.stringify(normalizeDocument({ value: filter.value }).value));
      predicates.push(`data->$${parameters.length - 1} ${operator} $${parameters.length}::jsonb`);
    }
    let order = "updated_at DESC, doc_id ASC";
    if (options.orderBy) {
      if (!FIELD.test(options.orderBy.field) || !["ASCENDING", "DESCENDING"].includes(options.orderBy.direction)) {
        throw new DocumentStoreError("Invalid query ordering.", 400);
      }
      parameters.push(options.orderBy.field);
      order = `(data->$${parameters.length}) ${options.orderBy.direction === "ASCENDING" ? "ASC" : "DESC"} NULLS LAST, doc_id ASC`;
    }
    const limit = Math.max(1, Math.min(200, Number(options.limit) || 50));
    const offset = Math.max(0, Math.min(100_000, Number(options.offset) || 0));
    parameters.push(limit, offset);
    const result = await this.queryDb(
      `SELECT * FROM user_documents WHERE ${predicates.join(" AND ")} ORDER BY ${order} LIMIT $${parameters.length - 1} OFFSET $${parameters.length}`,
      parameters,
    );
    return result.rows.map(row => this.document(row));
  }

  async list(collectionPath: string, limit = 100, offset = 0): Promise<StoredDocument[]> {
    const relative = this.relative(collectionPath, true);
    const parts = relative.split("/");
    const collectionId = parts.pop()!;
    const parentPath = `users/${this.userId}${parts.length ? "/" + parts.join("/") : ""}`;
    return this.query({ parentPath, collectionId, limit, offset });
  }

  /** Server-only keyset pagination: no 200-row or offset ceiling for sweeps. */
  async *matchingLifeDocuments(options: { kind: string; status?: string; dueBefore?: number; externalPending?: boolean }): AsyncGenerator<StoredDocument> {
    let cursor = "";
    for (;;) {
      const values: unknown[] = [this.userId, options.kind, cursor];
      const predicates = ["user_id=$1", "collection_path='records'", "data->>'kind'=$2", "doc_id>$3"];
      if (options.status !== undefined) { values.push(options.status); predicates.push(`data->'data'->>'status'=$${values.length}`); }
      if (options.dueBefore !== undefined) {
        values.push(Math.floor(options.dueBefore));
        predicates.push(`jsonb_typeof(data->'data'->'nextAt')='number' AND data->'data'->'nextAt' <= to_jsonb($${values.length}::bigint)`);
      }
      if (options.externalPending) predicates.push(`coalesce(data->'data'->>'externalComplete','false')<>'true' AND
        (data->'data'->'channels'->>'push'='true' OR data->'data'->'channels'->>'email'='true')`);
      const result = await this.queryDb(`SELECT * FROM user_documents WHERE ${predicates.join(" AND ")} ORDER BY doc_id LIMIT 200`, values);
      if (!result.rows.length) return;
      for (const row of result.rows) yield this.document(row);
      cursor = result.rows[result.rows.length - 1].doc_id;
    }
  }

  /** Server-only keyset pagination: no 200-row or offset ceiling for sweeps. */
  async *allDocuments(collectionPath: string): AsyncGenerator<StoredDocument> {
    const collection = this.relative(collectionPath, true);
    let cursor = "";
    for (;;) {
      const result = await this.queryDb(
        "SELECT * FROM user_documents WHERE user_id=$1 AND collection_path=$2 AND doc_id>$3 ORDER BY doc_id LIMIT 200",
        [this.userId, collection, cursor]);
      if (!result.rows.length) return;
      for (const row of result.rows) yield this.document(row);
      cursor = result.rows[result.rows.length - 1].doc_id;
    }
  }

  /** All operations inside the callback use one connection and one transaction. */
  async transaction<T>(operation: (store: DocumentStore) => Promise<T>): Promise<T> {
    if (this.connection) return operation(this);
    const { pool } = await import("@workspace/db");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize transactions for the same user, including absent deterministic IDs.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [this.userId]);
      const { assertAccountWritable } = await import("./account-lifecycle");
      await assertAccountWritable(client, this.userId);
      const result = await operation(new DocumentStore(this.userId, client as unknown as Queryable));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
}
