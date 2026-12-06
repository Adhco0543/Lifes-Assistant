import { createHash } from "node:crypto";
import { isAuthorizedCronRequest } from "../../../../lib/cronAuth";
import { canRunRadarSweep } from "../../../../lib/cronRadarPolicy";
import { DocumentStore, DocumentStoreError } from "../../../../../lib/document-store";
import type { OpenLoop } from "../../../../lib/workspaceTypes";
import { syncWorkspaceRadar, type WorkspaceRadarStore } from "../../../../lib/workspaceRadar";

export const runtime = "nodejs";
export const maxDuration = 300;

function radarStore(store: DocumentStore): WorkspaceRadarStore {
  const userPath = `users/${store.userId}`;
  return {
    async getRecentBusinessRecords(limit) {
      const records = await store.query({ parentPath: userPath, collectionId: "records",
        orderBy: { field: "updatedAt", direction: "DESCENDING" }, limit });
      return records.map(record => ({ id: record.id, ...record.data }));
    },
    async getLatestDraft(kind) {
      const draft = await store.getDocument(`${userPath}/drafts/${kind}`);
      const data = draft?.data.data;
      return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : null;
    },
    async createOpenLoop(loop) {
      const id = "workspace-" + createHash("sha256").update(`${loop.source}:${loop.sourceId}`).digest("hex").slice(0, 40);
      try {
        await store.createDocument(`${userPath}/openLoops`, {
          ...loop, userId: store.userId, createdAt: Date.now(), updatedAt: Date.now(),
        }, id);
      } catch (error) {
        if (!(error instanceof DocumentStoreError && error.status === 409)) throw error;
      }
      return id;
    },
    async updateOpenLoop(id, patch) {
      const { id: _id, createdAt: _createdAt, ...data } = patch;
      await store.patchDocument(`${userPath}/openLoops/${id}`, { ...data, updatedAt: Date.now() });
    },
    async resolveOpenLoop(id) {
      await store.patchDocument(`${userPath}/openLoops/${id}`, { status: "resolved", snoozedUntil: null, updatedAt: Date.now() });
    },
  };
}

/** One committed sweep per account/local calendar day across app opens and cron. */
export async function sweepUser(userId: string, foreground = false, requestedTimeZone?: string): Promise<boolean> {
  return new DocumentStore(userId).transaction(async store => {
    const root = `users/${userId}`;
    const [user, autonomy, preferences] = await Promise.all([
      store.getDocument(root), store.getDocument(`${root}/settings/autonomy`),
      store.getDocument(`${root}/drafts/assistant-preferences`),
    ]);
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
    if (marker?.data.localDay === localDay) return false;
    const documents = await store.query({ parentPath: root, collectionId: "openLoops",
      orderBy: { field: "updatedAt", direction: "DESCENDING" }, limit: 200 });
    const loops = documents.map(document => ({ ...document.data, id: document.id } as unknown as OpenLoop));
    await syncWorkspaceRadar(loops, radarStore(store), timeZone);
    await store.patchDocument(markerPath, { localDay, timeZone, completedAt: Date.now(), updatedAt: Date.now() });
    return true;
  });
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request, process.env.CRON_SECRET)) return Response.json({ error: "Unauthorized." }, { status: 401 });
  try {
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
    return Response.json({ scanned, skipped, failed });
  } catch {
    return Response.json({ error: "Scheduled Life Radar could not complete." }, { status: 503 });
  }
}
