import { sql } from "drizzle-orm";
import { pgTable, text, jsonb, integer, timestamp, primaryKey, index, check } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

/** All ownership is server-derived. The root user profile lives at profile/root. */
export const userDocuments = pgTable("user_documents", {
  userId: text("user_id").notNull(),
  collectionPath: text("collection_path").notNull(),
  docId: text("doc_id").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  primaryKey({ columns: [table.userId, table.collectionPath, table.docId] }),
  index("documents_updated").on(table.userId, table.collectionPath, table.updatedAt),
  index("documents_created").on(table.userId, table.collectionPath, table.createdAt),
  index("documents_data_updated").on(table.userId, table.collectionPath, sql`(${table.data}->'updatedAt')`, table.docId),
  index("documents_data_created").on(table.userId, table.collectionPath, sql`(${table.data}->'createdAt')`, table.docId),
  index("documents_data_timestamp").on(table.userId, table.collectionPath, sql`(${table.data}->'timestamp')`, table.docId),
  index("documents_kind").on(table.userId, table.collectionPath, sql`(${table.data}->'kind')`),
  index("documents_full_text").using("gin", sql`jsonb_to_tsvector('english'::regconfig, ${table.data}, '["string"]'::jsonb)`),
  check("document_size_limit", sql`octet_length(${table.data}::text) <= 524288`),
  check("document_version_positive", sql`${table.version} > 0`),
]);

export const insertUserDocumentSchema = createInsertSchema(userDocuments);
export type UserDocument = typeof userDocuments.$inferSelect;
