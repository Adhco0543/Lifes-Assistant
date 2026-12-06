import { isAuthorizedCronRequest } from "../../../../lib/cronAuth";
import { canRunRadarSweep } from "../../../../lib/cronRadarPolicy";
import { DocumentStore, DocumentStoreError } from "../../../../../lib/document-store";
import type { OpenLoop } from "../../../../lib/workspaceTypes";
import { syncWorkspaceRadar, type WorkspaceRadarStore } from "../../../../lib/workspaceRadar";
import { createSourceLoop } from "../../../../../lib/radar-loop-store";

export const runtime = "nodejs";
export const maxDuration = 300;

export function radarStore(store: DocumentStore, versions = new Map<string, string>()): WorkspaceRadarStore {
  const userPath = `users/${store.userId}`;
  return {
    async getRecentBusinessRecords() {
      const records = [];
      for await (const record of store.allDocuments(`${userPath}/records`)) records.push(record);
      return records.map(record => ({ id: record.id, ...record.data }));
    },
    async getLatestDraft(kind) {
      const draft = await store.getDocument(`${userPath}/drafts/${kind}`);
      const data = draft?.data.data;
      return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : null;
    },
    async createOpenLoop(loop) {
      return createSourceLoop(store, loop);
    },
    async updateOpenLoop(id, patch) {
      const { id: _id, createdAt: _createdAt, ...data } = patch;
      await patchRadarLoop(store, id, data, versions.get(id));
    },
    async resolveOpenLoop(id) {
      await patchRadarLoop(store, id, { status: "resolved", snoozedUntil: null }, versions.get(id));
    },
  };
}

/** A stale scan cannot undo a newer manual resolution/snooze, even outside our advisory lock. */
export async function patchRadarLoop(store: DocumentStore, id: string, patch: Record<string, unknown>, expectedVersion?: string): Promise<void> {
  const path = `users/${store.userId}/openLoops/${id}`;
  const current = await store.getDocument(path);
  if (!current) return;
  if (expectedVersion && current.updateTime !== expectedVersion) return;
  try {
    await store.patchDocument(path, { ...patch, updatedAt: Date.now() }, current.updateTime);
  } catch (error) {
    if (!(error instanceof DocumentStoreError && error.status === 409)) throw error;
    // Re-read on conflict; a user's latest state wins. A later scan can reconcile metadata.
    await store.getDocument(path);
  }
}

/** One committed sweep per account/local calendar day across app opens and cron. */
export async function sweepUser(userId: string, foreground = false, requestedTimeZone?: string, force = false): Promise<boolean> {
  return new DocumentStore(userId).transaction(async store => {
    const root = `users/${userId}`;
    // One PostgreSQL transaction connection: issue queries sequentially.
    const user = await store.getDocument(root);
    const autonomy = await store.getDocument(`${root}/settings/autonomy`);
    const preferences = await store.getDocument(`${root}/drafts/assistant-preferences`);
    if (!user?.data.profile || (!foreground && !canRunRadarSweep(autonomy?.data || {}))) return false;
    const profile = user.data.profile as Record<string, unknown>;
    const prefs = preferences?.data.data as Record<string, unknown> | undefined;
    let timeZone = String(requestedTimeZone || prefs?.timezone || profile.timezone || "UTC").slice(0, 100);
    try { new Intl.DateTimeFormat("en", { timeZone }).format(); } catch { timeZone = "UTC"; }
    const parts = new Intl.DateTimeFormat("en", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts();
    const field = (name: string) => parts.find(part => part.type === name)?.value || "";
    const localDay = `${field("year")}-${field("month")}-${field("day")}`;
    const markerPath = `${root}/settings/radar-sweep`;
    const marker = await store.getDocument(markerPath);
    if (!force && marker?.data.localDay === localDay) return false;
    const documents = [];
    for await (const document of store.allDocuments(`${root}/openLoops`)) documents.push(document);
    const loops = documents.map(document => ({ ...document.data, id: document.id } as unknown as OpenLoop));
    await syncWorkspaceRadar(loops, radarStore(store, new Map(documents.map(document => [document.id, document.updateTime]))), timeZone);
    await store.patchDocument(markerPath, { localDay, timeZone, completedAt: Date.now(), updatedAt: Date.now() });
    return true;
  });
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request, process.env.CRON_SECRET)) return Response.json({ error: "Unauthorized." }, { status: 401 });
  try {
    if (new URL(request.url).searchParams.get("scope") === "reminders") {
      const { sweepAllReminders } = await import("../../../../../lib/reminder-delivery");
      return Response.json(await sweepAllReminders());
    }
    const { pool } = await import("@workspace/db");
    let cursor = "";
    let scanned = 0; let skipped = 0; let failed = 0;
    for (;;) {
      const result = await pool.query<{ user_id: string }>(
        "SELECT DISTINCT user_id FROM user_documents WHERE user_id > $1 ORDER BY user_id LIMIT 200", [cursor]);
      if (!result.rows.length) break;
      for (const { user_id } of result.rows) {
        try { if (await sweepUser(user_id)) scanned++; else skipped++; } catch { failed++; }
      }
      cursor = result.rows[result.rows.length - 1].user_id;
    }
    const { sweepAllReminders } = await import("../../../../../lib/reminder-delivery");
    const reminders = await sweepAllReminders();
    return Response.json({ scanned, skipped, failed, reminders });
  } catch {
    return Response.json({ error: "Scheduled Life Radar could not complete." }, { status: 503 });
  }
}
