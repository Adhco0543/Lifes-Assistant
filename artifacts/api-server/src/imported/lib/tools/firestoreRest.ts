// Compatibility type names for imported business logic. There is no Firebase
// transport: all calls use a server-bound, owner-scoped PostgreSQL store.
export {
  DocumentStore as FirestoreRestClient,
  DocumentStoreError as FirestoreRestError,
  type StoredDocument as FirestoreDocument,
  type DocumentValue as FirestoreValue,
} from "../../../lib/document-store";
