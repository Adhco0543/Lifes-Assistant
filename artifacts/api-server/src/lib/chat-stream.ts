export type ChatSource = { title: string; url: string };
export type ChatEvent = { type: string; [key: string]: unknown };
export interface ChatHooks {
  emit: (event: ChatEvent) => void;
  signal: AbortSignal;
  partial: string;
  cancel: () => void;
}
const running = new Map<string, AbortController>();
export function cancelUserChats(userId: string): void {
  for (const [key, controller] of running) if (key.startsWith(userId + ":")) controller.abort();
}
export function registerChat(userId: string, requestId: string, controller: AbortController): () => void {
  const key = `${userId}:${requestId}`;
  running.set(key, controller);
  return () => { if (running.get(key) === controller) running.delete(key); };
}
export function cancelChat(userId: string, requestId: string): boolean {
  const controller = running.get(`${userId}:${requestId}`);
  if (!controller) return false;
  controller.abort(); return true;
}
export async function bufferedChat(operation: (hooks: ChatHooks) => Promise<Response>, userId: string, requestId: string): Promise<Response> {
  const controller = new AbortController();
  const unregister = registerChat(userId, requestId, controller);
  try {
    return await operation({ signal: controller.signal, emit() {}, partial: "", cancel: () => controller.abort() });
  } finally { unregister(); }
}
export function responseSources(value: unknown): ChatSource[] {
  const output = (value as { output?: Array<{ content?: Array<{ annotations?: Array<{ type?: string; title?: string; url?: string }> }> }> })?.output ?? [];
  const sources = new Map<string, ChatSource>();
  for (const item of output) for (const part of item.content ?? []) for (const annotation of part.annotations ?? []) {
    if (annotation.type !== "url_citation" || !annotation.url) continue;
    try {
      const url = new URL(annotation.url);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue;
      sources.set(url.href, { url: url.href, title: (annotation.title || url.hostname).slice(0, 200) });
    } catch { /* Ignore malformed/untrusted citation URLs. */ }
  }
  return [...sources.values()].slice(0, 12);
}
export async function requestChatCancellation(userId: string, requestId: string): Promise<boolean> {
  const stopped = cancelChat(userId, requestId);
  const { DocumentStore, DocumentStoreError } = await import("./document-store");
  const store = new DocumentStore(userId);
  const path = `users/${userId}/chatRequests/${requestId}`;
  return store.transaction(async transaction => {
    const current = await transaction.getDocument(path);
    if (current?.data.status === "completed") return stopped;
    if (current) await transaction.patchDocument(path, { cancelRequestedAt: Date.now() });
    else {
      try {
        await transaction.createDocument(`users/${userId}/chatRequests`, {
          status: "completed", createdAt: Date.now(), updatedAt: Date.now(), responseStatus: 200,
          responseBody: { type: "chat", message: "Generation stopped before it started.", cancelled: true, incomplete: true },
        }, requestId);
      } catch (error) {
        if (!(error instanceof DocumentStoreError && error.status === 409)) throw error;
        await transaction.patchDocument(path, { cancelRequestedAt: Date.now() });
      }
    }
    return true;
  });
}
export async function streamChat(operation: (hooks: ChatHooks) => Promise<Response>, userId: string, requestId: string): Promise<Response> {
  const abort = new AbortController();
  const unregister = registerChat(userId, requestId, abort);
  const encoder = new TextEncoder();
  let connected = true;
  let published = false;
  let resolveStarted!: (response: Response) => void;
  const ready = new Promise<Response>(resolve => { resolveStarted = resolve; });
  const publish = () => {
    if (!published) { published = true; queueMicrotask(() => resolveStarted(streamResponse)); }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: ChatEvent) => {
        if (event.type === "delta" || (event.type === "status" && /Adding|Working|Searching/.test(String(event.message)))) publish();
        if (connected) try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); } catch { connected = false; }
      };
      const hooks: ChatHooks = { signal: abort.signal, partial: "", emit, cancel: () => abort.abort() };
      const heartbeat = setInterval(() => { if (connected) try { controller.enqueue(encoder.encode(": keep-alive\n\n")); } catch { connected = false; } }, 10_000);
      emit({ type: "status", message: "Thinking…" });
      // A dropped socket only detaches the reader, never aborts a committed tool job.
      void operation(hooks).then(async response => {
        const data = await response.json();
        if (!published && !response.ok) {
          published = true;
          resolveStarted(Response.json(data, { status: response.status }));
          return;
        }
        publish();
        emit({ type: response.ok ? "done" : "error", status: response.status, data });
      }).catch(() => {
        const data = { error: "The assistant is temporarily unavailable. Retry the same message safely." };
        if (!published) { published = true; resolveStarted(Response.json(data, { status: 503 })); }
        else emit({ type: "error", status: 503, data });
      })
        .finally(() => { clearInterval(heartbeat); unregister(); if (connected) { connected = false; controller.close(); } });
    },
    cancel() { connected = false; },
  });
  const streamResponse = new Response(stream, { headers: {
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no", "Connection": "keep-alive",
  } });
  return ready;
}
