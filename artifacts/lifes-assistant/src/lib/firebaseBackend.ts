import type { FirebaseApp } from "firebase/app";
import { getApp, getApps, initializeApp } from "firebase/app";
import type { Auth, User } from "firebase/auth";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  getAuth,
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  initializeAuth,
  inMemoryPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  sendPasswordResetEmail,
  updateProfile,
} from "firebase/auth";
import type { Firestore } from "firebase/firestore";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit as queryLimit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { getFirestore } from "firebase/firestore";
import { buildLifeProfileDocument } from "./lifePreferences";

export interface ChatAttachmentMeta {
  name: string;
  type: string;
  size: number;
}

export interface ChatMessage {
  id: string;
  userId: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  edited?: boolean;
  tags?: string[];
  starred?: boolean;
  attachments?: ChatAttachmentMeta[];
}

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  businessContext?: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  tags?: string[];
  archived?: boolean;
  metadata?: Record<string, unknown>;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName?: string;
  businessType?: string;
  businessName?: string;
  createdAt: number;
  updatedAt: number;
}

export type ContinuityDevice = "desktop" | "tablet" | "phone" | "unknown";

export interface ContinuityState {
  view: string;
  label: string;
  context?: string;
  contextId?: string;
  device: ContinuityDevice;
  updatedAt: number;
}

export type OpenLoopStatus = "open" | "waiting" | "snoozed" | "resolved";
export type OpenLoopPriority = "low" | "medium" | "high";

export interface OpenLoop {
  id: string;
  title: string;
  summary?: string;
  status: OpenLoopStatus;
  priority: OpenLoopPriority;
  waitingOn?: string;
  nextAction?: string;
  dueAt?: number | null;
  source?: string;
  sourceId?: string;
  sourceExcerpt?: string;
  linkedView?: string;
  snoozedUntil?: number | null;
  userMarkedImportant?: boolean;
  archived?: boolean;
  createdAt: number;
  updatedAt: number;
}

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? "",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? "",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? "",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ?? "",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: import.meta.env.VITE_FIREBASE_APP_ID ?? "",
};

function notifyWorkspaceChanged(detail?: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("life-workspace-changed", {
      detail: detail || {},
    })
  );
}

class FirebaseBackend {
  private app: FirebaseApp | null = null;
  private auth: Auth | null = null;
  private db: Firestore | null = null;
  private initialized = false;

  async initialize(): Promise<void> {
    if (this.initialized) return;

    if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.appId) {
      console.warn("Firebase config is missing. Firebase features will be disabled.");
      this.initialized = true;
      return;
    }

    const existingApp = getApps().find((app) => app.name === "[DEFAULT]");

    this.app = existingApp ?? initializeApp(firebaseConfig);
    this.auth = getAuth(this.app);
    this.db = getFirestore(this.app);
    this.initialized = true;
  }

  isAvailable(): boolean {
    return Boolean(this.auth && this.db);
  }

  getCurrentUser(): User | null {
    return this.auth?.currentUser ?? null;
  }

  async waitForCurrentUser(): Promise<User | null> {
    await this.initialize();
    const auth = this.auth;
    if (!auth) return null;
    return new Promise((resolve) => {
      let unsubscribe = () => {};
      unsubscribe = onAuthStateChanged(
        auth,
        (user) => { unsubscribe(); resolve(user); },
        () => { unsubscribe(); resolve(null); }
      );
    });
  }

  getAuth(): Auth | null {
    return this.auth;
  }

  async getIdToken(): Promise<string | null> {
    await this.initialize();
    const user = this.auth?.currentUser;
    return user ? user.getIdToken() : null;
  }

  private async getServices(): Promise<{ auth: Auth; db: Firestore }> {
    await this.initialize();

    if (!this.auth || !this.db) {
      throw new Error("Firebase is not initialized. Check your .env.local file.");
    }

    return {
      auth: this.auth,
      db: this.db,
    };
  }

  private getUserId(): string {
    const uid = this.auth?.currentUser?.uid;
    if (!uid) throw new Error("Your session has ended. Sign in again to access your workspace.");
    return uid;
  }

  async signUp(email: string, password: string, displayName?: string): Promise<User> {
    const { auth, db } = await this.getServices();

    const result = await createUserWithEmailAndPassword(auth, email, password);

    if (displayName) {
      await updateProfile(result.user, { displayName });
    }

    const now = Date.now();

    try {
      await setDoc(
        doc(db, "users", result.user.uid),
        {
          id: result.user.uid,
          email: result.user.email ?? email,
          displayName: displayName ?? result.user.displayName ?? "",
          createdAt: now,
          updatedAt: now,
        },
        { merge: true }
      );
    } catch (error: any) {
      if (error?.code === "permission-denied") {
        console.warn("User profile write is restricted. Other account-scoped cloud paths will still be tested independently.");
      } else {
        throw error;
      }
    }

    return result.user;
  }

  async login(email: string, password: string): Promise<User> {
    const { auth } = await this.getServices();
    const result = await signInWithEmailAndPassword(auth, email, password);
    return result.user;
  }

  async sendPasswordReset(email: string): Promise<void> {
    const { auth } = await this.getServices();
    await sendPasswordResetEmail(auth, email);
  }

  async authorizeGoogleServices(
    services: Array<"drive" | "gmail" | "calendar" | "photos">
  ): Promise<{
    accessToken: string;
    email: string;
    name: string;
    photoURL: string;
    services: Array<"drive" | "gmail" | "calendar" | "photos">;
  }> {
    // IMPORTANT: No await before signInWithPopup. Browsers require the popup
    // to open while the original button click still has user activation.
    // Firebase is already initialized by the signed-in workspace.
    if (!this.app) {
      throw new Error("Firebase is not initialized. Sign in and reload the page.");
    }

    const existingConnectionApp = getApps().find((app) => app.name === "google-connection");
    const connectionApp = existingConnectionApp ??
      initializeApp(firebaseConfig, "google-connection");
    // Use ephemeral auth from the outset, rather than asynchronously changing
    // persistence immediately before the popup (which loses user activation).
    const connectionAuth = existingConnectionApp
      ? getAuth(connectionApp)
      : initializeAuth(connectionApp, {
          persistence: inMemoryPersistence,
          popupRedirectResolver: browserPopupRedirectResolver,
        });

    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });

    if (services.includes("drive")) {
      provider.addScope("https://www.googleapis.com/auth/drive.readonly");
    }
    if (services.includes("gmail")) {
      provider.addScope("https://www.googleapis.com/auth/gmail.readonly");
    }
    if (services.includes("calendar")) {
      provider.addScope("https://www.googleapis.com/auth/calendar.readonly");
    }
    if (services.includes("photos")) {
      provider.addScope(
        "https://www.googleapis.com/auth/photospicker.mediaitems.readonly"
      );
    }

    // Invoke immediately, synchronously from the click handler's call stack.
    const popupResult = signInWithPopup(connectionAuth, provider);
    try {
      const result = await popupResult;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const accessToken = credential?.accessToken || "";

      if (!accessToken) {
        throw new Error("Google did not return an access token.");
      }

      return {
        accessToken,
        email: result.user.email || "",
        name: result.user.displayName || "",
        photoURL: result.user.photoURL || "",
        services,
      };
    } finally {
      if (connectionAuth.currentUser) {
        await signOut(connectionAuth).catch(() => undefined);
      }
    }
  }

  async logout(): Promise<void> {
    const { auth } = await this.getServices();
    await signOut(auth);
  }

  async createConversation(title = "New Chat", businessContext?: string): Promise<string> {
    const { db } = await this.getServices();
    const userId = this.getUserId();
    const now = Date.now();

    const conversationRef = await addDoc(collection(db, "users", userId, "conversations"), {
      userId,
      title,
      businessContext: businessContext ?? "",
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      archived: false,
    });

    return conversationRef.id;
  }

  async getConversations(maxCount = 25): Promise<Conversation[]> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    const conversationsQuery = query(
      collection(db, "users", userId, "conversations"),
      orderBy("updatedAt", "desc"),
      queryLimit(maxCount)
    );

    const snapshot = await getDocs(conversationsQuery);

    return snapshot.docs.map((item) => {
      const data = item.data();

      return {
        id: item.id,
        userId: data.userId ?? userId,
        title: data.title ?? "New Chat",
        businessContext: data.businessContext ?? "",
        createdAt: data.createdAt ?? Date.now(),
        updatedAt: data.updatedAt ?? Date.now(),
        messageCount: data.messageCount ?? 0,
        tags: data.tags ?? [],
        archived: data.archived ?? false,
        metadata: data.metadata ?? {},
      };
    });
  }

  onConversationsChange(callback: (conversations: Conversation[]) => void): () => void {
    if (!this.db) {
      return () => {};
    }

    const userId = this.getUserId();

    const conversationsQuery = query(
      collection(this.db, "users", userId, "conversations"),
      orderBy("updatedAt", "desc"),
      queryLimit(100)
    );

    return onSnapshot(conversationsQuery, (snapshot) => {
      const conversations = snapshot.docs.map((item) => {
        const data = item.data();

        return {
          id: item.id,
          userId: data.userId ?? userId,
          title: data.title ?? "New Chat",
          businessContext: data.businessContext ?? "",
          createdAt: data.createdAt ?? Date.now(),
          updatedAt: data.updatedAt ?? Date.now(),
          messageCount: data.messageCount ?? 0,
          tags: data.tags ?? [],
          archived: data.archived ?? false,
          metadata: data.metadata ?? {},
        };
      });

      callback(conversations);
    });
  }

  async saveMessage(message: ChatMessage): Promise<void> {
    const { db } = await this.getServices();

    if (!message.conversationId || message.conversationId === "local") {
      return;
    }

    const userId = this.getUserId();
    const now = Date.now();
    const messageRef = doc(db, "users", userId, "conversations", message.conversationId, "messages", message.id);
    const conversationRef = doc(db, "users", userId, "conversations", message.conversationId);

    await runTransaction(db, async (transaction) => {
      const savedMessage = await transaction.get(messageRef);
      if (savedMessage.exists()) return;
      transaction.set(messageRef, message);
      transaction.set(conversationRef, {
        updatedAt: now,
        messageCount: increment(1),
      }, { merge: true });
    });
  }

  async getMessages(conversationId: string, maxCount = 100): Promise<ChatMessage[]> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    const messagesQuery = query(
      collection(db, "users", userId, "conversations", conversationId, "messages"),
      orderBy("timestamp", "desc"),
      queryLimit(maxCount)
    );

    const snapshot = await getDocs(messagesQuery);

    // Fetch the newest messages, then restore chronological display order.
    return snapshot.docs.slice().reverse().map((item) => {
      const data = item.data();

      return {
        id: data.id ?? item.id,
        userId: data.userId ?? userId,
        conversationId: data.conversationId ?? conversationId,
        role: data.role ?? "assistant",
        content: data.content ?? "",
        timestamp: data.timestamp ?? Date.now(),
        edited: data.edited ?? false,
        tags: data.tags ?? [],
        starred: data.starred ?? false,
        attachments: Array.isArray(data.attachments)
          ? data.attachments
              .filter((attachment: unknown) => Boolean(attachment && typeof attachment === "object"))
              .map((attachment: any) => ({
                name: String(attachment.name || "Attachment"),
                type: String(attachment.type || "application/octet-stream"),
                size: Number(attachment.size || 0),
              }))
          : [],
      };
    });
  }

  async searchMessages(term: string): Promise<ChatMessage[]> {
    const normalizedTerm = term.toLowerCase().trim();

    if (!normalizedTerm) {
      return [];
    }

    const conversations = await this.getConversations(20);
    const results: ChatMessage[] = [];

    for (const conversation of conversations) {
      const messages = await this.getMessages(conversation.id, 100);
      const matches = messages.filter((message) =>
        message.content.toLowerCase().includes(normalizedTerm)
      );

      results.push(...matches);
    }

    return results.slice(0, 100);
  }

  async trackEvent(eventName: string, data: Record<string, unknown> = {}): Promise<void> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    await addDoc(collection(db, "users", userId, "events"), {
      eventName,
      data,
      createdAt: Date.now(),
    });
  }

  async getRecentEvents(maxCount = 50): Promise<Array<Record<string, unknown>>> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    const eventsQuery = query(
      collection(db, "users", userId, "events"),
      orderBy("createdAt", "desc"),
      queryLimit(maxCount)
    );

    const snapshot = await getDocs(eventsQuery);

    return snapshot.docs.map((item) => ({
      id: item.id,
      ...item.data(),
    }));
  }

  async saveDraft(kind: "quote" | "email" | string, data: Record<string, unknown>): Promise<void> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    await setDoc(
      doc(db, "users", userId, "drafts", kind),
      {
        kind,
        data,
        updatedAt: Date.now(),
      },
      { merge: true }
    );

    if (kind === "work-quote" || kind === "work-email") {
      notifyWorkspaceChanged({ type: "draft", kind });
    }
  }

  async getLatestDraft(kind: "quote" | "email" | string): Promise<Record<string, unknown> | null> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    const snapshot = await getDoc(doc(db, "users", userId, "drafts", kind));

    if (!snapshot.exists()) {
      return null;
    }

    return (snapshot.data().data as Record<string, unknown>) ?? null;
  }

  async updateUserProfile(userId: string, data: Record<string, unknown>): Promise<void> {
    const { db, auth } = await this.getServices();
    const user = auth.currentUser;
    if (!user) throw new Error("Authentication required to save Life preferences.");
    if (user.uid !== userId) throw new Error("Cannot update another user's profile.");
    // The authenticated user's root document is the canonical profile location.
    // Merge only the profile field to preserve account metadata and other data.
    const profileRef = doc(db, "users", userId);
    const existing = await getDoc(profileRef);
    const previous = existing.exists() ? (existing.data().profile as Record<string, unknown> | undefined) : undefined;
    const profile = buildLifeProfileDocument(data, previous || {});
    await setDoc(profileRef, { profile }, { merge: true });
  }

  async getUserProfile(userId: string): Promise<Record<string, unknown> | null> {
    const { db, auth } = await this.getServices();
    const user = auth.currentUser;
    if (!user) return null;
    if (user.uid !== userId) throw new Error("Cannot read another user's profile.");
    const snapshot = await getDoc(doc(db, "users", userId));
    if (snapshot.exists() && snapshot.data().profile) {
      return snapshot.data().profile as Record<string, unknown>;
    }
    // Existing users may have completed onboarding under the previous path.
    const legacy = await getDoc(doc(db, "users", userId, "settings", "lifeProfile"));
    if (!legacy.exists()) return null;
    const profile = legacy.data();
    if (profile.mode) {
      try {
        await setDoc(doc(db, "users", userId), { profile }, { merge: true });
      } catch (error) {
        console.warn("Legacy Life profile loaded; canonical migration will retry later.", error);
      }
    }
    return profile;
  }

  async saveLifeProfile(data: Record<string, unknown>): Promise<void> {
    const userId = this.getUserId();
    return this.updateUserProfile(userId, data);
  }

  async getLifeProfile(): Promise<Record<string, unknown> | null> {
    const userId = this.getUserId();
    return this.getUserProfile(userId);
  }

  async testCloudSync(): Promise<{ ok: boolean; checkedAt: number }> {
    const { db, auth } = await this.getServices();
    const user = auth.currentUser;

    if (!user) {
      throw new Error("Authentication required for cloud sync.");
    }

    const checkedAt = Date.now();
    const probeRef = doc(db, "users", user.uid, "sync", "health");

    await setDoc(
      probeRef,
      {
        userId: user.uid,
        checkedAt,
        source: "lifes-assistant",
      },
      { merge: true }
    );

    const snapshot = await getDoc(probeRef);

    if (!snapshot.exists() || Number(snapshot.data().checkedAt || 0) !== checkedAt) {
      throw new Error("Cloud sync write could not be verified.");
    }

    await deleteDoc(probeRef);

    return { ok: true, checkedAt };
  }

  async saveBusinessRecord(kind: string, data: Record<string, unknown>): Promise<string> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    const recordRef = await addDoc(collection(db, "users", userId, "records"), {
      kind,
      data,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    notifyWorkspaceChanged({ type: "record-created", kind, recordId: recordRef.id });
    return recordRef.id;
  }

  async getRecentBusinessRecords(maxCount = 25): Promise<Array<Record<string, unknown>>> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    const recordsQuery = query(
      collection(db, "users", userId, "records"),
      orderBy("updatedAt", "desc"),
      queryLimit(maxCount)
    );

    const snapshot = await getDocs(recordsQuery);

    return snapshot.docs.map((item) => ({
      id: item.id,
      ...item.data(),
    }));
  }

  async updateBusinessRecord(recordId: string, data: Record<string, unknown>): Promise<void> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    await updateDoc(doc(db, "users", userId, "records", recordId), {
      data,
      updatedAt: Date.now(),
    });

    notifyWorkspaceChanged({ type: "record-updated", recordId });
  }

  async deleteBusinessRecord(recordId: string): Promise<void> {
    const { db } = await this.getServices();
    const userId = this.getUserId();

    await deleteDoc(doc(db, "users", userId, "records", recordId));
    notifyWorkspaceChanged({ type: "record-deleted", recordId });
  }

  async saveContinuityState(
    state: Omit<ContinuityState, "updatedAt">
  ): Promise<ContinuityState> {
    const { db, auth } = await this.getServices();
    const user = auth.currentUser;

    if (!user) {
      throw new Error("Authentication required for continuity sync.");
    }

    const next: ContinuityState = {
      ...state,
      updatedAt: Date.now(),
    };

    await setDoc(
      doc(db, "users", user.uid, "continuity", "current"),
      {
        ...next,
        userId: user.uid,
      },
      { merge: true }
    );

    return next;
  }

  async getContinuityState(): Promise<ContinuityState | null> {
    const { db, auth } = await this.getServices();
    const user = auth.currentUser;

    if (!user) return null;

    const snapshot = await getDoc(
      doc(db, "users", user.uid, "continuity", "current")
    );

    if (!snapshot.exists()) return null;

    const data = snapshot.data();

    return {
      view: String(data.view || "home"),
      label: String(data.label || "Life's Assistant"),
      context: data.context ? String(data.context) : undefined,
      contextId: data.contextId ? String(data.contextId) : undefined,
      device:
        data.device === "desktop" ||
        data.device === "tablet" ||
        data.device === "phone"
          ? data.device
          : "unknown",
      updatedAt: Number(data.updatedAt || Date.now()),
    };
  }

  onContinuityStateChange(
    callback: (state: ContinuityState | null) => void
  ): () => void {
    if (!this.db || !this.auth?.currentUser) {
      return () => {};
    }

    const ref = doc(
      this.db,
      "users",
      this.auth.currentUser.uid,
      "continuity",
      "current"
    );

    return onSnapshot(ref, (snapshot) => {
      if (!snapshot.exists()) {
        callback(null);
        return;
      }

      const data = snapshot.data();

      callback({
        view: String(data.view || "home"),
        label: String(data.label || "Life's Assistant"),
        context: data.context ? String(data.context) : undefined,
        contextId: data.contextId ? String(data.contextId) : undefined,
        device:
          data.device === "desktop" ||
          data.device === "tablet" ||
          data.device === "phone"
            ? data.device
            : "unknown",
        updatedAt: Number(data.updatedAt || Date.now()),
      });
    });
  }

  async createOpenLoop(
    loop: Omit<OpenLoop, "id" | "createdAt" | "updatedAt">
  ): Promise<string> {
    const { db, auth } = await this.getServices();
    const user = auth.currentUser;

    if (!user) {
      throw new Error("Authentication required for Life Radar.");
    }

    const now = Date.now();
    const ref = await addDoc(collection(db, "users", user.uid, "openLoops"), {
      ...loop,
      userId: user.uid,
      createdAt: now,
      updatedAt: now,
    });

    return ref.id;
  }

  async getOpenLoops(maxCount = 50): Promise<OpenLoop[]> {
    const { db, auth } = await this.getServices();
    const user = auth.currentUser;

    if (!user) throw new Error("Sign in to check Life Radar.");

    const openLoopsQuery = query(
      collection(db, "users", user.uid, "openLoops"),
      orderBy("updatedAt", "desc"),
      queryLimit(maxCount)
    );

    const snapshot = await getDocs(openLoopsQuery);

    return snapshot.docs.map((item) => {
      const data = item.data();

      return {
        id: item.id,
        title: String(data.title || "Open loop"),
        summary: data.summary ? String(data.summary) : undefined,
        status:
          data.status === "waiting" ||
          data.status === "snoozed" ||
          data.status === "resolved"
            ? data.status
            : "open",
        priority:
          data.priority === "high" || data.priority === "low"
            ? data.priority
            : "medium",
        waitingOn: data.waitingOn ? String(data.waitingOn) : undefined,
        nextAction: data.nextAction ? String(data.nextAction) : undefined,
        dueAt: data.dueAt ? Number(data.dueAt) : null,
        source: data.source ? String(data.source) : undefined,
        sourceId: data.sourceId ? String(data.sourceId) : undefined,
        sourceExcerpt: data.sourceExcerpt
          ? String(data.sourceExcerpt)
          : undefined,
        linkedView: data.linkedView ? String(data.linkedView) : undefined,
        snoozedUntil: data.snoozedUntil ? Number(data.snoozedUntil) : null,
        userMarkedImportant: data.userMarkedImportant === true,
        archived: data.archived === true,
        createdAt: Number(data.createdAt || Date.now()),
        updatedAt: Number(data.updatedAt || Date.now()),
      } as OpenLoop;
    });
  }

  onOpenLoopsChange(callback: (loops: OpenLoop[]) => void, onError?: (error: Error) => void): () => void {
    if (!this.db || !this.auth?.currentUser) {
      return () => {};
    }

    const openLoopsQuery = query(
      collection(this.db, "users", this.auth.currentUser.uid, "openLoops"),
      orderBy("updatedAt", "desc"),
      queryLimit(50)
    );

    return onSnapshot(openLoopsQuery, (snapshot) => {
      const loops = snapshot.docs.map((item) => {
        const data = item.data();

        return {
          id: item.id,
          title: String(data.title || "Open loop"),
          summary: data.summary ? String(data.summary) : undefined,
          status:
            data.status === "waiting" ||
            data.status === "snoozed" ||
            data.status === "resolved"
              ? data.status
              : "open",
          priority:
            data.priority === "high" || data.priority === "low"
              ? data.priority
              : "medium",
          waitingOn: data.waitingOn ? String(data.waitingOn) : undefined,
          nextAction: data.nextAction ? String(data.nextAction) : undefined,
          dueAt: data.dueAt ? Number(data.dueAt) : null,
          source: data.source ? String(data.source) : undefined,
          sourceId: data.sourceId ? String(data.sourceId) : undefined,
          sourceExcerpt: data.sourceExcerpt
            ? String(data.sourceExcerpt)
            : undefined,
          linkedView: data.linkedView ? String(data.linkedView) : undefined,
          snoozedUntil: data.snoozedUntil ? Number(data.snoozedUntil) : null,
          userMarkedImportant: data.userMarkedImportant === true,
          archived: data.archived === true,
          createdAt: Number(data.createdAt || Date.now()),
          updatedAt: Number(data.updatedAt || Date.now()),
        } as OpenLoop;
      });

      callback(loops);
    }, (error) => onError?.(error));
  }

  async makeTaskFromOpenLoop(loop: OpenLoop): Promise<string> {
    const { db } = await this.getServices();
    const uid = this.getUserId();
    const taskId = `radar-task-${loop.id}`;
    const taskRef = doc(db, "users", uid, "records", taskId);
    const loopRef = doc(db, "users", uid, "openLoops", loop.id);
    await runTransaction(db, async transaction => {
      const existingTask = await transaction.get(taskRef);
      const currentLoop = await transaction.get(loopRef);
      if (!currentLoop.exists()) throw new Error("This Radar item is no longer available. Refresh your list.");
      const now = Date.now();
      if (!existingTask.exists()) {
        const source = currentLoop.data();
        const due = Number(source.dueAt);
        transaction.set(taskRef, {
          kind: "task", userId: uid, createdAt: now, updatedAt: now,
          data: {
            title: String(source.nextAction || source.title || "Follow up"),
            status: "open",
            dueDate: due > 0 && Number.isFinite(due) ? new Date(due).toISOString().slice(0, 10) : "",
            priority: source.priority === "high" || source.priority === "low" ? source.priority : "normal",
            projectId: "", projectName: "", source: "life-radar", sourceOpenLoopId: loop.id,
          },
        });
        transaction.set(doc(db, "users", uid, "events", taskId), {
          eventName: "life_radar.task_created", userId: uid, createdAt: now,
          data: { openLoopId: loop.id, recordId: taskId, title: String(source.title || "Follow up"), actor: "user" },
        });
      }
      transaction.update(loopRef, { status: "resolved", snoozedUntil: null, updatedAt: now });
    });
    notifyWorkspaceChanged({ type: "radar-task-created", recordId: taskId });
    return taskId;
  }

  async updateOpenLoop(
    openLoopId: string,
    patch: Partial<Omit<OpenLoop, "id" | "createdAt">>
  ): Promise<void> {
    const { db, auth } = await this.getServices();
    const user = auth.currentUser;

    if (!user) {
      throw new Error("Authentication required for Life Radar.");
    }

    await updateDoc(
      doc(db, "users", user.uid, "openLoops", openLoopId),
      {
        ...patch,
        updatedAt: Date.now(),
      }
    );
  }

  async resolveOpenLoop(openLoopId: string): Promise<void> {
    await this.updateOpenLoop(openLoopId, {
      status: "resolved",
      snoozedUntil: null,
    });
  }

  async snoozeOpenLoop(openLoopId: string, until: number): Promise<void> {
    await this.updateOpenLoop(openLoopId, {
      status: "snoozed",
      snoozedUntil: until,
    });
  }
}

export const firebaseBackend = new FirebaseBackend();
