export type OpenLoopStatus = "open" | "waiting" | "snoozed" | "resolved";
export type OpenLoopPriority = "low" | "medium" | "high";
export interface OpenLoop {
  id: string; title: string; summary?: string; status: OpenLoopStatus; priority: OpenLoopPriority;
  waitingOn?: string; nextAction?: string; dueAt?: number | null; source?: string; sourceId?: string;
  sourceExcerpt?: string; linkedView?: string; snoozedUntil?: number | null; userMarkedImportant?: boolean;
  archived?: boolean; createdAt: number; updatedAt: number;
}
