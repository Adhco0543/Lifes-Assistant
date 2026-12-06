import { Router } from "express";
import {
  DocumentStore, DocumentStoreError, validateCollectionPath, validateDocumentId,
  type DocumentQuery,
} from "../lib/document-store";
import { getExpressUser, devTestAuthEnabled, createDevSession, DEV_COOKIE } from "../lib/request-session";
import { sweepUser } from "../imported/app/api/cron/life-radar/route";
import { createSourceLoop } from "../lib/radar-loop-store";
import { removeConversation } from "./conversations";

const router = Router();
async function protectLifeData(store: DocumentStore, path: string, id: string | undefined, data?: Record<string, unknown>) {
  const previous = id ? await store.getDocument(`users/${store.userId}/${path}/${id}`) : null;
  const reserved = new Set(["list", "reminder", "reminder_occurrence", "tracker", "tracker_entry", "reminder_delivery",
    "inventory", "inventory_adjustment", "routine", "routine_run", "meal_plan", "email_draft", "research-result", "situation-proposal", "meal-proposal"]);
  if (reserved.has(String(data?.kind)) || reserved.has(String(previous?.data.kind)) ||
    (path === "settings" && (id === "web-push" || id?.startsWith("life-"))) ||
    (path === "events" && id?.startsWith("life-"))) {
    throw new DocumentStoreError("Use the validated workspace action endpoint for this item.", 403);
  }
  if (path === "profile" && data?.profile && typeof data.profile === "object") {
    const profile = data.profile as Record<string, unknown>, old = (previous?.data.profile || {}) as Record<string, unknown>;
    for (const key of ["tailoredSetup", "tailoringInvitationDismissed"]) {
      if (key in profile && JSON.stringify(profile[key]) !== JSON.stringify(old[key])) throw new DocumentStoreError("Review tailored preferences before applying them.", 403);
      if (key in old) profile[key] = old[key];
    }
  }
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DocumentStoreError("An object is required.", 400);
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string") throw new DocumentStoreError("A string is required.", 400);
  return value;
}
function boundedInteger(value: unknown, fallback: number, max: number): number {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > max) throw new DocumentStoreError("Invalid pagination.", 400);
  return number;
}
function collection(value: unknown): string {
  const path = string(value);
  validateCollectionPath(path);
  return path;
}

router.post("/dev/sign-in", (req, res) => {
  if (!devTestAuthEnabled()) { res.sendStatus(404); return; }
  const supplied = req.body?.userId;
  if (typeof supplied !== "string" || !/^test_[A-Za-z0-9_-]{1,80}$/.test(supplied)) {
    res.status(400).json({ error: "A fictional test_ account is required." }); return;
  }
  res.cookie(DEV_COOKIE, createDevSession(supplied), {
    httpOnly: true, sameSite: "strict", secure: req.secure, maxAge: 60 * 60_000, path: "/",
  });
  res.json({ user: { uid: supplied, email: `${supplied}@example.invalid`, displayName: "Test User" }, testOnly: true });
});
router.post("/dev/sign-out", (_req, res) => {
  if (!devTestAuthEnabled()) { res.sendStatus(404); return; }
  res.clearCookie(DEV_COOKIE, { path: "/" });
  res.json({ ok: true });
});
router.get("/session", (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.json({ user: getExpressUser(req), developmentTestAuth: devTestAuthEnabled() });
});

router.use(["/documents", "/workspace"], (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

router.get("/documents", async (req, res, next) => {
  try {
    const user = getExpressUser(req)!;
    const store = new DocumentStore(user.uid);
    const path = collection(req.query.collectionPath);
    const root = `users/${user.uid}`;
    if (req.query.docId !== undefined) {
      const id = string(req.query.docId);
      validateDocumentId(id);
      res.json({ document: await store.getDocument(`${root}/${path}/${id}`) });
      return;
    }
    const parts = path.split("/");
    const collectionId = parts.pop()!;
    const orderField = req.query.orderBy === undefined ? "updatedAt" : string(req.query.orderBy);
    const direction = req.query.direction === "asc" ? "ASCENDING" : "DESCENDING";
    const limit = boundedInteger(req.query.limit, 50, 200);
    const offset = boundedInteger(req.query.offset, 0, 100_000);
    const documents = await store.query({
      parentPath: root + (parts.length ? "/" + parts.join("/") : ""), collectionId,
      limit, offset, orderBy: { field: orderField, direction },
    });
    res.json({ documents, nextOffset: documents.length === limit ? offset + documents.length : null });
  } catch (error) { next(error); }
});

router.post("/documents/query", async (req, res, next) => {
  try {
    const body = object(req.body);
    const path = collection(body.collectionPath);
    const parts = path.split("/");
    const collectionId = parts.pop()!;
    const user = getExpressUser(req)!;
    const filters = body.filters;
    if (filters !== undefined && !Array.isArray(filters)) throw new DocumentStoreError("Invalid filters.", 400);
    const orderBy = body.orderBy === undefined ? undefined : object(body.orderBy);
    if (filters?.some(item => !item || typeof item !== "object" || Array.isArray(item))) throw new DocumentStoreError("Invalid filter.", 400);
    const documents = await new DocumentStore(user.uid).query({
      parentPath: `users/${user.uid}${parts.length ? "/" + parts.join("/") : ""}`, collectionId,
      filters: filters as DocumentQuery["filters"],
      orderBy: orderBy as DocumentQuery["orderBy"],
      limit: boundedInteger(body.limit, 50, 200), offset: boundedInteger(body.offset, 0, 100_000),
    });
    res.json({ documents });
  } catch (error) { next(error); }
});

router.post("/documents", async (req, res, next) => {
  try {
    const body = object(req.body);
    const user = getExpressUser(req)!;
    const path = collection(body.collectionPath);
    if (path === "chatRequests") throw new DocumentStoreError("Chat request state is server-owned.", 403);
    const id = body.docId === undefined ? undefined : string(body.docId);
    const data = object(body.data);
    if (path === "profile") Object.assign(data, { email: user.email || "", displayName: user.displayName || "", emailVerified: user.emailVerified === true });
    const store = new DocumentStore(user.uid);
    const docId = await store.transaction(async tx => {
      await protectLifeData(tx, path, id, data);
      return path === "openLoops" ? createSourceLoop(tx, data)
        : tx.createDocument(`users/${user.uid}/${path}`, data, id);
    });
    res.status(201).json({ id: docId });
  } catch (error) { next(error); }
});

router.patch("/documents", async (req, res, next) => {
  try {
    const body = object(req.body);
    const user = getExpressUser(req)!;
    const path = collection(body.collectionPath);
    if (path === "chatRequests") throw new DocumentStoreError("Chat request state is server-owned.", 403);
    const id = string(body.docId);
    validateDocumentId(id);
    const data = object(body.data);
    if (path === "profile") Object.assign(data, { email: user.email || "", displayName: user.displayName || "", emailVerified: user.emailVerified === true });
    const store = new DocumentStore(user.uid);
    await store.transaction(async tx => {
      await protectLifeData(tx, path, id, data);
      await tx.patchDocument(`users/${user.uid}/${path}/${id}`, data,
        body.version === undefined ? undefined : string(body.version));
    });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

router.delete("/documents", async (req, res, next) => {
  try {
    const user = getExpressUser(req)!;
    const path = collection(req.query.collectionPath);
    if (path === "chatRequests") throw new DocumentStoreError("Chat request state is server-owned.", 403);
    const id = string(req.query.docId);
    validateDocumentId(id);
    await protectLifeData(new DocumentStore(user.uid), path, id);
    if (path === "conversations") await removeConversation(user.uid, id);
    else await new DocumentStore(user.uid).deleteDocument(`users/${user.uid}/${path}/${id}`);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

export async function saveMessageAtomically(store: DocumentStore, input: Record<string, unknown>): Promise<void> {
  const conversationId = string(input.conversationId);
  const id = string(input.id);
  validateDocumentId(conversationId);
  validateDocumentId(id);
  if (!["user", "assistant"].includes(string(input.role)) || typeof input.content !== "string"
      || input.content.length > 100_000) throw new DocumentStoreError("Invalid message.", 400);
  const root = `users/${store.userId}`;
  await store.transaction(async transaction => {
    const conversationPath = `${root}/conversations/${conversationId}`;
    const conversation = await transaction.getDocument(conversationPath);
    if (!conversation) throw new DocumentStoreError("Conversation not found.", 404);
    const messagePath = `${conversationPath}/messages/${id}`;
    if (await transaction.getDocument(messagePath)) return;
    await transaction.createDocument(`${conversationPath}/messages`, { ...input, userId: store.userId }, id);
    await transaction.patchDocument(conversationPath, {
      updatedAt: Date.now(), messageCount: Number(conversation.data.messageCount || 0) + 1,
    });
  });
}

export async function makeTaskAtomically(store: DocumentStore, loopId: string): Promise<string> {
  validateDocumentId(loopId);
  const taskId = `radar-task-${loopId}`;
  validateDocumentId(taskId);
  const root = `users/${store.userId}`;
  await store.transaction(async transaction => {
    const loop = await transaction.getDocument(`${root}/openLoops/${loopId}`);
    if (!loop) throw new DocumentStoreError("This Radar item is no longer available. Refresh your list.", 404);
    if (!await transaction.getDocument(`${root}/records/${taskId}`)) {
      const source = loop.data;
      const now = Date.now();
      const due = Number(source.dueAt);
      await transaction.createDocument(`${root}/records`, {
        kind: "task", userId: store.userId, createdAt: now, updatedAt: now,
        data: {
          title: String(source.nextAction || source.title || "Follow up"), status: "open",
          dueDate: due > 0 && Number.isFinite(due) ? new Date(due).toISOString().slice(0, 10) : "",
          priority: source.priority === "high" || source.priority === "low" ? source.priority : "normal",
          projectId: "", projectName: "", source: "life-radar", sourceOpenLoopId: loopId,
        },
      }, taskId);
      await transaction.createDocument(`${root}/events`, {
        eventName: "life_radar.task_created", userId: store.userId, createdAt: now,
        data: { openLoopId: loopId, recordId: taskId, title: String(source.title || "Follow up"), actor: "user" },
      }, taskId);
    }
    await transaction.patchDocument(`${root}/openLoops/${loopId}`, {
      status: "resolved", snoozedUntil: null, updatedAt: Date.now(),
    });
  });
  return taskId;
}
router.post("/workspace/save-message", async (req, res, next) => {
  try {
    await saveMessageAtomically(new DocumentStore(getExpressUser(req)!.uid), object(req.body));
    res.json({ ok: true });
  } catch (error) { next(error); }
});
router.post("/workspace/task-from-loop", async (req, res, next) => {
  try {
    const id = await makeTaskAtomically(new DocumentStore(getExpressUser(req)!.uid), string(req.body?.loopId));
    res.json({ id });
  } catch (error) { next(error); }
});
router.post("/workspace/open", async (req, res, next) => {
  try {
    const user = getExpressUser(req)!;
    const store = new DocumentStore(user.uid);
    if (!await store.getDocument(`users/${user.uid}`)) {
      try {
        await store.createDocument(`users/${user.uid}/profile`, {
          id: user.uid, email: user.email || "", displayName: user.displayName || "",
          createdAt: Date.now(), updatedAt: Date.now(),
        }, "root");
      } catch (error) {
        if (!(error instanceof DocumentStoreError && error.status === 409)) throw error;
      }
    }
    const timeZone = typeof req.body?.timeZone === "string" ? req.body.timeZone.slice(0, 100) : undefined;
    const swept = await sweepUser(user.uid, true, timeZone);
    res.json({ ok: true, swept });
  } catch (error) { next(error); }
});
export default router;
