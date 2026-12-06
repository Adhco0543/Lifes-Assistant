import OpenAI from "openai";

if (!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
  throw new Error("AI_INTEGRATIONS_OPENAI_BASE_URL must be set. Provision Replit AI Integrations.");
}
if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
  throw new Error("AI_INTEGRATIONS_OPENAI_API_KEY must be set. Provision Replit AI Integrations.");
}
export const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

export const primaryModel = () => process.env.OPENAI_MODEL || "gpt-6.2-astra";
export const fallbackModel = () => process.env.OPENAI_FALLBACK_MODEL || "gpt-5.4-mini";
export const AI_UNAVAILABLE = "The assistant is temporarily unavailable. Your message was kept for retry.";

/** Keep the imported Responses-shaped tool loop even if a proxy needs Chat tools. */
async function chatCompletionsFallback(payload: Record<string, any>, model: string): Promise<Response> {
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
  });
  const message = result.choices[0]?.message;
  const output = (message?.tool_calls ?? []).filter(call => call.type === "function").map(call => ({
    type: "function_call", call_id: call.id, name: call.function.name, arguments: call.function.arguments,
  }));
  return Response.json({ output_text: message?.content ?? "", output, model: result.model, transport: "chat-completions" });
}

export async function callAiResponse(payload: Record<string, any>): Promise<Response> {
  let lastStatus = 503;
  for (const model of [...new Set([payload.model || primaryModel(), fallbackModel()])]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await openai.responses.create({
          ...payload, model,
        } as OpenAI.Responses.ResponseCreateParamsNonStreaming).asResponse();
      } catch (error) {
        const status = error instanceof OpenAI.APIError ? error.status ?? 503 : 503;
        lastStatus = status;
        if (payload.tools?.length && [400, 404, 422].includes(status)) {
          try { return await chatCompletionsFallback(payload, model); }
          catch (fallbackError) {
            lastStatus = fallbackError instanceof OpenAI.APIError ? fallbackError.status ?? 503 : 503;
          }
        }
        if (![429, 500, 502, 503, 504].includes(lastStatus) || attempt === 1) break;
        await new Promise(resolve => setTimeout(resolve, 400 * 2 ** attempt));
      }
    }
  }
  return Response.json({ error: AI_UNAVAILABLE }, { status: lastStatus >= 400 && lastStatus < 600 ? lastStatus : 503 });
}
