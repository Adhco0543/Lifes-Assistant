import { buildLifeProfileDocument } from "./lifePreferences";
import { authenticatedFetch } from "./authenticatedFetch";

export interface AppUser { uid: string; email: string | null; displayName: string | null; photoURL?: string | null; deletionPending?: boolean }
export interface ChatAttachmentMeta { name: string; type: string; size: number }
export interface ChatMessage {
  id: string; userId: string; conversationId: string; role: "user" | "assistant";
  content: string; timestamp: number; edited?: boolean; tags?: string[]; starred?: boolean;
  attachments?: ChatAttachmentMeta[];
  sources?: Array<{ title: string; url: string }>;
  actions?: import("./chatApiContracts").ChatAction[];
  incomplete?: boolean;
  cancelled?: boolean;
  revisionOf?: { kind: "edit" | "regenerate"; messageId: string };
}
export interface Conversation {
  id: string; userId: string; title: string; businessContext?: string; createdAt: number;
  updatedAt: number; messageCount: number; pinned?: boolean; tags?: string[]; archived?: boolean; metadata?: Record<string, unknown>;
}
export interface UserProfile {
  id: string; email: string; displayName?: string; businessType?: string; businessName?: string;
  createdAt: number; updatedAt: number;
}
export type ContinuityDevice = "desktop" | "tablet" | "phone" | "unknown";
export interface ContinuityState {
  view: string; label: string; context?: string; contextId?: string; device: ContinuityDevice; updatedAt: number;
}
export type OpenLoopStatus = "open" | "waiting" | "snoozed" | "resolved";
export type OpenLoopPriority = "low" | "medium" | "high";
export interface OpenLoop {
  id: string; title: string; summary?: string; status: OpenLoopStatus; priority: OpenLoopPriority;
  waitingOn?: string; nextAction?: string; dueAt?: number | null; source?: string; sourceId?: string;
  sourceExcerpt?: string; linkedView?: string; snoozedUntil?: number | null;
  userMarkedImportant?: boolean; archived?: boolean; createdAt: number; updatedAt: number;
}
type Document = { id: string; data: Record<string, any>; updateTime: string };
type Listener = (user: AppUser | null) => void;
export const apiPath = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api${path}`;

function notifyWorkspaceChanged(detail: Record<string, unknown> = {}): void {
  window.dispatchEvent(new CustomEvent("life-workspace-changed", { detail }));
}

class Backend {
  constructor() {
    if (typeof window !== "undefined") window.addEventListener("storage", event => {
      if (event.key === "life-session-signed-out") this.setAuthUser(null);
    });
  }
  private user: AppUser | null = null;
  private initialized = false;
  private initialization?: Promise<void>;
  private generation = 0;
  private listeners = new Set<Listener>();
  private signOut?: () => Promise<void>;

  /** Clerk supplies UI identity; API authorization always uses its verified cookie. */
  setAuthUser(user: AppUser | null, signOut?: () => Promise<void>): void {
    this.signOut = signOut;
    const changed = this.user?.uid !== user?.uid;
    this.user = user;
    if (changed) {
      this.generation++;
      for (const listener of this.listeners) listener(user);
      if (user && !user.deletionPending) {
        void this.request("/workspace/open", {
          method: "POST",
          body: JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        }).then(() => notifyWorkspaceChanged({ type: "workspace-opened" })).catch(error => {
          window.dispatchEvent(new CustomEvent("life-workspace-read-error", { detail: error.message }));
        });
      }
    }
  }
  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialization ??= (async () => {
      const response = await authenticatedFetch(apiPath("/session"), { credentials: "same-origin", cache: "no-store" });
      if (response.status === 401) this.setAuthUser(null, this.signOut);
      else {
        if (!response.ok) throw new Error("Your workspace connection is temporarily unavailable.");
        const result = await response.json();
        const user = result.user;
        this.setAuthUser(user ? { uid: user.uid, email: user.email ?? null, displayName: user.displayName ?? null, deletionPending: user.deletionPending } : null, this.signOut);
      }
      this.initialized = true;
    })().catch(error => { this.initialization = undefined; throw error; });
    return this.initialization;
  }
  isAvailable(): boolean { return Boolean(this.user); }
  getCurrentUser(): AppUser | null { return this.user; }
  getAuth(): Backend { return this; }
  async waitForCurrentUser(): Promise<AppUser | null> { await this.initialize(); return this.user; }
  onAuthStateChanged(callback: Listener): () => void {
    this.listeners.add(callback);
    queueMicrotask(() => { if (this.listeners.has(callback)) callback(this.user); });
    return () => this.listeners.delete(callback);
  }
  async logout(): Promise<void> {
    const previousUid = this.user?.uid;
    const response = await authenticatedFetch(apiPath("/session"), { credentials: "same-origin", cache: "no-store" });
    const session = response.ok ? await response.json() : null;
    if (session?.developmentTestAuth && this.user?.uid.startsWith("test_")) {
      await this.request("/dev/sign-out", { method: "POST", body: "{}" });
    } else if (this.signOut) await this.signOut();
    if (previousUid) sessionStorage.removeItem("life-chat-draft:" + previousUid);
    this.setAuthUser(null);
    try { window.localStorage.setItem("life-session-signed-out", String(Date.now())); } catch { /* Browser storage may be disabled. */ }
    this.initialized = false;
    this.initialization = undefined;
    window.dispatchEvent(new Event("life-session-changed"));
  }
  private uid(): string {
    if (!this.user) throw new Error("Your session has ended. Sign in again to access your workspace.");
    return this.user.uid;
  }
  async finishAccountDeletion(expectedUid?: string): Promise<void> {
    if (expectedUid && this.user?.uid !== expectedUid) return;
    const uid = this.user?.uid;
    const signOut = this.signOut;
    try { if (uid) for (const storage of [localStorage, sessionStorage]) {
      for (const key of Object.keys(storage)) if ((key.startsWith("life") || key.startsWith("chatbot_name:")) && key.includes(uid)) storage.removeItem(key);
    } } catch { /* Account removal must finish even if browser storage is disabled. */ }
    this.setAuthUser(null);
    this.initialized = false;
    this.initialization = undefined;
    try { localStorage.setItem("life-session-signed-out", String(Date.now())); } catch { /* Storage is optional. */ }
    window.dispatchEvent(new Event("life-session-changed"));
    try { await signOut?.(); } catch { /* The removed identity and deletion guard already reject stale sessions. */ }
  }
  async updateConversation(id: string, change: { title?: string; pinned?: boolean }): Promise<void> {
    await this.request("/conversations/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(change) });
    notifyWorkspaceChanged({ type: "conversation" });
  }
  async deleteConversation(id: string): Promise<void> {
    await this.request("/conversations/" + encodeURIComponent(id), { method: "DELETE" });
    notifyWorkspaceChanged({ type: "conversation" });
  }
  async findConversations(search = "", offset = 0): Promise<{ conversations: Conversation[]; nextOffset: number | null }> {
    const result = await this.request("/conversations?" + new URLSearchParams({ search, offset: String(offset), limit: "100" }));
    return { conversations: result.documents.map((doc: Document) => ({ ...doc.data, id: doc.id, userId: this.uid() })), nextOffset: result.nextOffset };
  }
  async request(path: string, options: RequestInit = {}): Promise<any> {
    const generation = this.generation;
    const response = await authenticatedFetch(apiPath(path), {
      ...options, credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", ...options.headers },
    });
    if (generation !== this.generation) throw new Error("The signed-in account changed. Refresh this view.");
    const result = await response.json().catch(() => ({}));
    if (generation !== this.generation) throw new Error("The signed-in account changed. Refresh this view.");
    if (!response.ok) {
      if (response.status === 401) this.setAuthUser(null, this.signOut);
      throw new Error(typeof result.error === "string" ? result.error : "Your workspace could not be loaded. Please retry.");
    }
    return result;
  }
  private async list(collectionPath: string, orderBy = "updatedAt", maxCount = 50): Promise<Document[]> {
    this.uid();
    const wanted = Math.max(1, Math.min(1000, maxCount));
    const documents: Document[] = [];
    while (documents.length < wanted) {
      const limit = Math.min(200, wanted - documents.length);
      const query = new URLSearchParams({ collectionPath, orderBy, limit: String(limit), offset: String(documents.length) });
      const result = await this.request("/documents?" + query);
      if (!Array.isArray(result.documents)) throw new Error("The workspace returned an invalid list. Please retry.");
      documents.push(...result.documents);
      if (result.nextOffset == null || result.documents.length === 0) break;
    }
    return documents;
  }
  private async get(collectionPath: string, docId: string): Promise<Document | null> {
    this.uid();
    const query = new URLSearchParams({ collectionPath, docId });
    return (await this.request("/documents?" + query)).document;
  }
  private async create(collectionPath: string, data: Record<string, unknown>, docId?: string): Promise<string> {
    this.uid();
    const result = await this.request("/documents", { method: "POST", body: JSON.stringify({ collectionPath, docId, data }) });
    notifyWorkspaceChanged({ collectionPath, id: result.id });
    return result.id;
  }
  private async patch(collectionPath: string, docId: string, data: Record<string, unknown>, version?: string): Promise<void> {
    this.uid();
    await this.request("/documents", { method: "PATCH", body: JSON.stringify({ collectionPath, docId, data, version }) });
    notifyWorkspaceChanged({ collectionPath, id: docId });
  }
  private async remove(collectionPath: string, docId: string): Promise<void> {
    this.uid();
    await this.request("/documents?" + new URLSearchParams({ collectionPath, docId }), { method: "DELETE" });
    notifyWorkspaceChanged({ collectionPath, id: docId });
  }
  private subscribe<T>(load: () => Promise<T>, callback: (value: T) => void, onError?: (error: Error) => void): () => void {
    const generation = this.generation;
    let active = true;
    let refreshId = 0;
    const refresh = async () => {
      if (!active || document.visibilityState === "hidden" || generation !== this.generation) return;
      const id = ++refreshId;
      try {
        const value = await load();
        if (active && id === refreshId && generation === this.generation) callback(value);
      } catch (error) {
        if (!active || id !== refreshId || generation !== this.generation) return;
        const failure = error instanceof Error ? error : new Error("Workspace refresh failed.");
        onError?.(failure);
        window.dispatchEvent(new CustomEvent("life-workspace-read-error", { detail: failure.message }));
      }
    };
    const tick = () => { void refresh(); };
    const timer = window.setInterval(tick, 20_000);
    window.addEventListener("life-workspace-changed", tick);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    tick();
    return () => {
      active = false; refreshId++;
      window.clearInterval(timer);
      window.removeEventListener("life-workspace-changed", tick);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }
  async createConversation(title = "New Chat", businessContext?: string): Promise<string> {
    const now = Date.now();
    return this.create("conversations", { userId: this.uid(), title, businessContext: businessContext ?? "", createdAt: now, updatedAt: now, messageCount: 0, archived: false });
  }
  async getConversations(maxCount = 25): Promise<Conversation[]> {
    return (await this.list("conversations", "updatedAt", maxCount)).map(item => ({
      id: item.id, userId: this.uid(), title: item.data.title ?? "New Chat", businessContext: item.data.businessContext ?? "",
      createdAt: item.data.createdAt ?? 0, updatedAt: item.data.updatedAt ?? 0, messageCount: item.data.messageCount ?? 0,
      tags: item.data.tags ?? [], archived: item.data.archived ?? false, metadata: item.data.metadata ?? {},
    }));
  }
  onConversationsChange(callback: (value: Conversation[]) => void, onError?: (error: Error) => void): () => void {
    return this.subscribe(() => this.getConversations(100), callback, onError);
  }
  async saveMessage(message: ChatMessage): Promise<void> {
    if (!message.conversationId || message.conversationId === "local") return;
    await this.request("/workspace/save-message", { method: "POST", body: JSON.stringify({ ...message, userId: this.uid() }) });
    notifyWorkspaceChanged({ type: "message-saved", conversationId: message.conversationId });
  }
  async getMessages(conversationId: string, maxCount = 100): Promise<ChatMessage[]> {
    return (await this.list(`conversations/${conversationId}/messages`, "timestamp", maxCount)).reverse().map(item => ({
      ...item.data, id: item.data.id ?? item.id, userId: this.uid(), conversationId,
      role: item.data.role ?? "assistant", content: item.data.content ?? "", timestamp: item.data.timestamp ?? 0,
    } as ChatMessage));
  }
  async searchMessages(term: string): Promise<ChatMessage[]> {
    const normalized = term.toLowerCase().trim();
    if (!normalized) return [];
    const results: ChatMessage[] = [];
    for (const conversation of await this.getConversations(20)) {
      results.push(...(await this.getMessages(conversation.id, 100)).filter(message => message.content.toLowerCase().includes(normalized)));
    }
    return results.slice(0, 100);
  }
  async trackEvent(eventName: string, data: Record<string, unknown> = {}): Promise<void> {
    await this.create("events", { eventName, data, createdAt: Date.now() });
  }
  async getRecentEvents(maxCount = 50): Promise<Array<Record<string, unknown>>> {
    return (await this.list("events", "createdAt", maxCount)).map(item => ({ id: item.id, ...item.data }));
  }
  async saveDraft(kind: string, data: Record<string, unknown>): Promise<void> {
    await this.patch("drafts", kind, { kind, data, updatedAt: Date.now() });
  }
  async getLatestDraft(kind: string): Promise<Record<string, unknown> | null> {
    return (await this.get("drafts", kind))?.data.data ?? null;
  }
  async updateUserProfile(userId: string, data: Record<string, unknown>): Promise<void> {
    if (userId !== this.uid()) throw new Error("Cannot update another user's profile.");
    const previous = await this.get("profile", "root");
    const profile = buildLifeProfileDocument(data, previous?.data.profile ?? {});
    await this.patch("profile", "root", { profile }, previous?.updateTime);
    await this.request("/workspace/open", {
      method: "POST", body: JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
  }
  async getUserProfile(userId: string): Promise<Record<string, unknown> | null> {
    if (userId !== this.uid()) throw new Error("Cannot read another user's profile.");
    const root = await this.get("profile", "root");
    if (root?.data.profile) return root.data.profile;
    return (await this.get("settings", "lifeProfile"))?.data ?? null;
  }
  async saveLifeProfile(data: Record<string, unknown>): Promise<void> { await this.updateUserProfile(this.uid(), data); }
  async getLifeProfile(): Promise<Record<string, unknown> | null> { return this.getUserProfile(this.uid()); }
  async testCloudSync(): Promise<{ ok: boolean; checkedAt: number }> {
    const checkedAt = Date.now();
    await this.patch("sync", "health", { userId: this.uid(), checkedAt, source: "lifes-assistant" });
    if ((await this.get("sync", "health"))?.data.checkedAt !== checkedAt) throw new Error("Cloud sync write could not be verified.");
    await this.remove("sync", "health");
    return { ok: true, checkedAt };
  }
  async saveBusinessRecord(kind: string, data: Record<string, unknown>): Promise<string> {
    const now = Date.now();
    return this.create("records", { kind, data, createdAt: now, updatedAt: now });
  }
  async getRecentBusinessRecords(maxCount = 25): Promise<Array<Record<string, unknown>>> {
    return (await this.list("records", "updatedAt", maxCount)).map(item => ({ id: item.id, ...item.data }));
  }
  async updateBusinessRecord(recordId: string, data: Record<string, unknown>): Promise<void> {
    await this.patch("records", recordId, { data, updatedAt: Date.now() });
  }
  async deleteBusinessRecord(recordId: string): Promise<void> { await this.remove("records", recordId); }
  async saveContinuityState(state: Omit<ContinuityState, "updatedAt">): Promise<ContinuityState> {
    const next = { ...state, updatedAt: Date.now() };
    await this.patch("continuity", "current", { ...next, userId: this.uid() });
    return next;
  }
  async getContinuityState(): Promise<ContinuityState | null> {
    const item = await this.get("continuity", "current");
    return item ? item.data as unknown as ContinuityState : null;
  }
  onContinuityStateChange(callback: (value: ContinuityState | null) => void, onError?: (error: Error) => void): () => void {
    return this.subscribe(() => this.getContinuityState(), callback, onError);
  }
  async createOpenLoop(loop: Omit<OpenLoop, "id" | "createdAt" | "updatedAt">): Promise<string> {
    const now = Date.now();
    return this.create("openLoops", { ...loop, userId: this.uid(), createdAt: now, updatedAt: now });
  }
  async getOpenLoops(maxCount = 50): Promise<OpenLoop[]> {
    return (await this.list("openLoops", "updatedAt", maxCount)).map(item => ({ ...item.data, id: item.id } as OpenLoop));
  }
  onOpenLoopsChange(callback: (value: OpenLoop[]) => void, onError?: (error: Error) => void): () => void {
    return this.subscribe(() => this.getOpenLoops(50), callback, onError);
  }
  async makeTaskFromOpenLoop(loop: OpenLoop): Promise<string> {
    const result = await this.request("/workspace/task-from-loop", { method: "POST", body: JSON.stringify({ loopId: loop.id }) });
    notifyWorkspaceChanged({ type: "radar-task-created", recordId: result.id });
    return result.id;
  }
  async updateOpenLoop(id: string, patch: Partial<Omit<OpenLoop, "id" | "createdAt">>): Promise<void> {
    await this.patch("openLoops", id, { ...patch, updatedAt: Date.now() });
  }
  async resolveOpenLoop(id: string): Promise<void> { await this.updateOpenLoop(id, { status: "resolved", snoozedUntil: null }); }
  async snoozeOpenLoop(id: string, until: number): Promise<void> { await this.updateOpenLoop(id, { status: "snoozed", snoozedUntil: until }); }
}
export const backend = new Backend();
// Compatibility identifier for preserved components; storage is PostgreSQL.
export { backend as firebaseBackend };
export function onAuthStateChanged(auth: Backend, callback: Listener, _onError?: (error: Error) => void): () => void {
  return auth.onAuthStateChanged(callback);
}
