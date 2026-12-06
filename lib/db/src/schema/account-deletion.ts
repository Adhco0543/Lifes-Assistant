import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

/** A completed guard contains no raw account ID or user content. */
export const accountDeletionGuards = pgTable("account_deletion_guards", {
  accountKey: text("account_key").primaryKey(),
  userId: text("user_id"),
  state: text("state").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
});
export const insertAccountDeletionGuardSchema = createInsertSchema(accountDeletionGuards);
