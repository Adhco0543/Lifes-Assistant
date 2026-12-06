import { sql } from "drizzle-orm";
import { pgTable, text, integer, timestamp, primaryKey, index, check } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

/** Server-only accounting; never exposed through the browser document store. */
export const assistantAllowances = pgTable("assistant_allowances", {
  userId: text("user_id").primaryKey(),
  dailyMessages: integer("daily_messages").notNull(),
  dailyAttachments: integer("daily_attachments").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [check("allowances_nonnegative", sql`${t.dailyMessages} >= 0 AND ${t.dailyAttachments} >= 0`)]);

export const assistantUsage = pgTable("assistant_usage", {
  userId: text("user_id").notNull(),
  requestId: text("request_id").notNull(),
  kind: text("kind").notNull(),
  day: text("day").notNull(),
  attachments: integer("attachments").notNull().default(0),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.userId, t.kind, t.requestId] }),
  index("assistant_usage_window").on(t.userId, t.kind, t.createdAt),
  index("assistant_usage_daily").on(t.userId, t.day),
]);
export const insertAssistantAllowanceSchema = createInsertSchema(assistantAllowances);
export const insertAssistantUsageSchema = createInsertSchema(assistantUsage);
