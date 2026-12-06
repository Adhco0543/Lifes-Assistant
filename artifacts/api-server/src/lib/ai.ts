import OpenAI from "openai";
import { recordAiUsage } from "./usage";

if (!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
  throw new Error("AI_INTEGRATIONS_OPENAI_BASE_URL must be set. Provision Replit AI Integrations.");
}
if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
  throw new Error("AI_INTEGRATIONS_OPENAI_API_KEY must be set. Provision Replit AI Integrations.");
}
export const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  timeout: 90_000,
  maxRetries: 0,
});

export const primaryModel = () => process.env.OPENAI_MODEL || "gpt-6.2-astra";
export const fallbackModel = () => process.env.OPENAI_FALLBACK_MODEL || "gpt-5.4-mini";
export const AI_UNAVAILABLE = "The assistant is temporarily unavailable. Your message was kept for retry.";

/** Keep the imported Responses-shaped tool loop even if a proxy needs Chat tools. */
async function chatCompletionsFallback(payload: Record<string, any>, model: string, signal?: AbortSignal): Promise<Response> {
  const messages: any[] = [{ role: "system", content: String(payload.instructions || "") }];
  const input = typeof payload.input === "string" ? [{ role: "user", content: payload.input }] : payload.input ?? [];
  for (let index = 0; index < input.length; index++) {
    const item = input[index];
    if (item.type === "function_call") {
      const calls = [item];
      while (input[index + 1]?.type === "function_call") calls.push(input[++index]);
      messages.push({ role: "assistant", content: null, tool_calls: calls.map(call => ({
        id: call.call_id, type: "function", function: { name: call.name, arguments: call.arguments },
      })) });
    } else if (item.type === "function_call_output") {
      messages.push({ role: "tool", tool_call_id: item.call_id, content: String(item.output) });
    } else {
      const content = Array.isArray(item.content) ? item.content.map((part: any) =>
        part.type === "input_image"
          ? { type: "image_url", image_url: { url: part.image_url, detail: part.detail || "auto" } }
          : { type: "text", text: String(part.text || "") }) : item.content;
      messages.push({ role: item.role || "user", content });
    }
  }
  const result = await openai.chat.completions.create({
    model, messages, max_completion_tokens: payload.max_output_tokens || 8192,
    ...(payload.tools?.length ? {
      tools: payload.tools.map((tool: any) => ({
        type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters, strict: tool.strict },
      })),
      tool_choice: payload.tool_choice || "auto",
    } : {}),
  }, { signal });
  const message = result.choices[0]?.message;
  await recordAiUsage({ input_tokens: result.usage?.prompt_tokens, output_tokens: result.usage?.completion_tokens }, result.model);
  const output = (message?.tool_calls ?? []).filter(call => call.type === "function").map(call => ({
    type: "function_call", call_id: call.id, name: call.function.name, arguments: call.function.arguments,
  }));
  return Response.json({ output_text: message?.content ?? "", output, model: result.model, transport: "chat-completions",
    incomplete_details: result.choices[0]?.finish_reason === "length" ? { reason: "max_output_tokens" } : undefined });
}

export type AiStreamHooks = {
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  onStatus?: (status: string) => void;
};
export async function callAiResponse(payload: Record<string, any>, hooks?: AiStreamHooks): Promise<Response> {
  let lastStatus = 503;
  let emitted = false;
  for (const model of [...new Set([payload.model || primaryModel(), fallbackModel()])]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (hooks?.signal?.aborted) throw new DOMException("Stopped", "AbortError");
        if (hooks?.onDelta) {
          try {
            const stream = await openai.responses.create({ ...payload, model, stream: true } as OpenAI.Responses.ResponseCreateParamsStreaming, { signal: hooks.signal });
            let completed: OpenAI.Responses.Response | undefined;
            for await (const event of stream) {
              if (event.type === "response.output_text.delta") {
                emitted = true; hooks.onDelta(event.delta);
              } else if (event.type === "response.web_search_call.in_progress") {
                hooks.onStatus?.("Searching the web…");
              } else if (event.type === "response.completed" || event.type === "response.incomplete") {
                completed = event.response;
              } else if (event.type === "response.failed" || event.type === "error") {
                throw new Error(AI_UNAVAILABLE);
              }
            }
            if (!completed) throw new Error(AI_UNAVAILABLE);
            await recordAiUsage(completed.usage, completed.model);
            return Response.json(completed);
          } catch (error) {
            if (hooks.signal?.aborted || emitted) throw error;
            if (!(error instanceof OpenAI.APIError) || ![400, 404, 422].includes(error.status ?? 0)) throw error;
            hooks.onStatus?.("Live streaming is unavailable; preparing the reply…");
          }
        }
        const result = await openai.responses.create({
          ...payload, model, stream: false,
        } as OpenAI.Responses.ResponseCreateParamsNonStreaming, { signal: hooks?.signal });
        await recordAiUsage(result.usage, result.model);
        return Response.json(result);
      } catch (error) {
        if (hooks?.signal?.aborted || emitted) throw error;
        const status = error instanceof OpenAI.APIError ? error.status ?? 503 : 503;
        if (error instanceof OpenAI.APIError) {
          const { logger } = await import("./logger");
          const details = error as unknown as { code?: string; param?: string };
          const safe = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_.[\]-]{1,120}$/.test(value) ? value : undefined;
          logger.warn({ status, code: safe(details.code), param: safe(details.param) }, "AI transport rejected a request");
        }
        lastStatus = status;
        if (payload.tools?.length && [400, 404, 422].includes(status)) {
          try {
            const hasSearch = payload.tools.some((tool: any) => tool.type === "web_search");
            if (hasSearch) hooks?.onStatus?.("Web search is unavailable; answering without live sources.");
            return await chatCompletionsFallback({ ...payload,
              instructions: payload.instructions + (hasSearch ? "\nLive web search is unavailable. Do not claim to browse or verify current facts; explain this limitation." : ""),
              tools: payload.tools.filter((tool: any) => tool.type === "function"),
            }, model, hooks?.signal);
          }
          catch (fallbackError) {
            lastStatus = fallbackError instanceof OpenAI.APIError ? fallbackError.status ?? 503 : 503;
          }
        }
        if (![429, 500, 502, 503, 504].includes(lastStatus) || attempt === 1) break;
        await new Promise(resolve => setTimeout(resolve, 400 * 2 ** attempt));
      }
    }
  }
  return Response.json({ error: AI_UNAVAILABLE }, { status: 503 });
}
