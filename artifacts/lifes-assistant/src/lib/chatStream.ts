import { authenticatedFetch } from "./authenticatedFetch";
import { apiPath } from "./backend";
import { parseChatApiResponse, parseChatActions, type ChatApiResponse, type ChatAction } from "./chatApiContracts";

export async function readChatResponse(response: Response, callbacks: { delta: (text: string) => void; status: (message: string) => void; actions?: (actions: ChatAction[]) => void }): Promise<ChatApiResponse> {
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    callbacks.actions?.(parseChatActions(data.actions));
    throw new Error("Chat service: " + (data.error || data.message || "The assistant is temporarily unavailable. Retry safely."));
  }
  if (!response.headers.get("content-type")?.includes("text/event-stream")) return parseChatApiResponse(await response.json());
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Chat service: Live connection unavailable. Retry this same message safely.");
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        const line = frame.split("\n").filter(line => line.startsWith("data: ")).map(line => line.slice(6)).join("\n");
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type === "delta" && typeof event.text === "string") callbacks.delta(event.text);
        else if (event.type === "status" && typeof event.message === "string") callbacks.status(event.message);
        else if (event.type === "actions") callbacks.actions?.(parseChatActions(event.actions));
        else if (event.type === "done") return parseChatApiResponse(event.data);
        else if (event.type === "error") {
          callbacks.actions?.(parseChatActions(event.data?.actions));
          throw new Error("Chat service: " + (event.data?.error || event.data?.message || "The assistant is temporarily unavailable. Retry safely."));
        }
      }
      if (done) throw new Error("Chat service: The connection dropped. Your request may still finish. Retry this same message safely.");
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
export async function sendChat(payload: Record<string, unknown>, callbacks: Parameters<typeof readChatResponse>[1]) {
  const streaming = typeof ReadableStream !== "undefined";
  let response = await authenticatedFetch(apiPath("/chat"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, stream: streaming }) });
  if ([406, 415, 501].includes(response.status)) response = await authenticatedFetch(apiPath("/chat"), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, stream: false }),
  });
  return readChatResponse(response, callbacks);
}
