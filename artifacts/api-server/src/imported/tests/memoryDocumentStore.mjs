import { DocumentStoreError, normalizeDocument } from "../../lib/document-store.ts";

/** No HTTP transport, environment access, SDK or database connection. */
export function memoryDocumentStore(initial = {}, userId = "u1") {
  const docs = initial instanceof Map ? initial : new Map(Object.entries(initial));
  const versions = new Map();
  let counter = docs.size;
  function own(path) {
    if (path !== `users/${userId}` && !path.startsWith(`users/${userId}/`)) throw new DocumentStoreError("Different owner.", 403);
  }
  const store = {
    userId, docs, calls: [],
    async getDocument(path) {
      own(path);
      return docs.has(path) ? { id: path.split("/").at(-1), path, data: structuredClone(docs.get(path)), updateTime: String(versions.get(path) || 1) } : null;
    },
    async createDocument(collection, data, id = `doc${++counter}`) {
      own(collection);
      const path = `${collection}/${id}`;
      if (docs.has(path)) throw new DocumentStoreError("Document already exists.", 409);
      docs.set(path, normalizeDocument(data)); versions.set(path, 1);
      return id;
    },
    async patchDocument(path, patch, version) {
      own(path);
      if (version !== undefined && (!docs.has(path) || String(versions.get(path) || 1) !== version)) {
        throw new DocumentStoreError("Document changed.", 409);
      }
      docs.set(path, normalizeDocument({ ...docs.get(path), ...patch }));
      versions.set(path, (versions.get(path) || 1) + 1);
    },
    async deleteDocument(path) { own(path); docs.delete(path); },
    async query({ parentPath, collectionId, filters = [], orderBy, limit = 50, offset = 0 }) {
      own(parentPath);
      const prefix = `${parentPath}/${collectionId}/`;
      let result = [...docs].filter(([path]) => path.startsWith(prefix) && path.split("/").length === prefix.split("/").length)
        .filter(([, data]) => filters.every(filter => filter.op === "EQUAL" ? data[filter.field] === filter.value
          : filter.op === "GREATER_THAN_OR_EQUAL" ? data[filter.field] >= filter.value : data[filter.field] < filter.value));
      if (orderBy) result.sort((a, b) => {
        const left = a[1][orderBy.field], right = b[1][orderBy.field];
        return (left < right ? -1 : left > right ? 1 : 0) * (orderBy.direction === "DESCENDING" ? -1 : 1);
      });
      return result.slice(offset, offset + limit).map(([path, data]) => ({
        id: path.split("/").at(-1), path, data: structuredClone(data), updateTime: String(versions.get(path) || 1),
      }));
    },
    async transaction(operation) {
      const backup = structuredClone([...docs]);
      const oldVersions = new Map(versions);
      try { return await operation(store); }
      catch (error) {
        docs.clear(); for (const [path, data] of backup) docs.set(path, data);
        versions.clear(); for (const [path, version] of oldVersions) versions.set(path, version);
        throw error;
      }
    },
  };
  return store;
}
