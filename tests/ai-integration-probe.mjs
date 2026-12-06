// Explicit, small, paid development probes. Never part of the offline unit suite.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
const require = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const OpenAI = require("openai").default;
if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT) throw new Error("Development probes only.");
const client = new OpenAI({
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  timeout: 90_000, maxRetries: 1,
});
const model = process.env.OPENAI_MODEL || "gpt-6.2-astra";
let failures = 0;
async function probe(name, fn) {
  try { console.log(JSON.stringify({ probe: name, model, passed: true, ...await fn() })); }
  catch (error) {
    failures++;
    console.log(JSON.stringify({ probe: name, model, passed: false, status: error.status, code: error.code, errorType: error.error?.type }));
  }
}
await probe("responses-function-calling", async () => {
  const result = await client.responses.create({
    model, input: "Call record_probe with ok true. This is a fictional validation, not an external action.",
    tools: [{ type: "function", name: "record_probe", description: "Record a fictional probe result.",
      parameters: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false }, strict: true }],
    tool_choice: { type: "function", name: "record_probe" }, max_output_tokens: 8192,
  });
  const call = result.output.find(item => item.type === "function_call");
  if (call?.name !== "record_probe" || JSON.parse(call.arguments).ok !== true) throw new Error("Function call missing.");
  return { actualModel: result.model, tool: call.name, argumentsValid: true };
});
function png() {
  const crc = buffer => {
    let value = 0xffffffff;
    for (const byte of buffer) {
      value ^= byte;
      for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    }
    return (value ^ 0xffffffff) >>> 0;
  };
  const chunk = (name, data) => {
    const type = Buffer.from(name);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc(Buffer.concat([type, data])));
    return Buffer.concat([length, type, data, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(128, 0); header.writeUInt32BE(128, 4); header[8] = 8; header[9] = 2;
  const scanlines = Buffer.alloc(128 * (128 * 3 + 1));
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) scanlines[y * 385 + 1 + x * 3] = 255;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", header), chunk("IDAT", deflateSync(scanlines)), chunk("IEND", Buffer.alloc(0))]);
}
await probe("responses-image-input", async () => {
  const result = await client.responses.create({
    model, input: [{ role: "user", content: [
      { type: "input_text", text: "What color is this square? Answer with one color word." },
      { type: "input_image", image_url: `data:image/png;base64,${png().toString("base64")}`, detail: "low" },
    ] }], max_output_tokens: 8192,
  });
  if (!/\bred\b/i.test(result.output_text)) throw new Error("Image color not recognized.");
  return { actualModel: result.model, recognizedColor: "red" };
});
await probe("audio-transcription", async () => {
  const dir = new URL("../generated-artifacts/migration-tests/", import.meta.url);
  await mkdir(dir, { recursive: true });
  const path = new URL("speech-probe.wav", dir);
  execFileSync("espeak", ["-w", path.pathname, "The assistant test is ready."]);
  const result = await client.audio.transcriptions.create({
    file: new File([await readFile(path)], "speech-probe.wav", { type: "audio/wav" }),
    model: process.env.TRANSCRIPTION_MODEL || "gpt-4o-mini-transcribe", response_format: "json",
  });
  if (!/assistant/i.test(result.text) || !/ready/i.test(result.text)) throw new Error("Speech sample was not recognized.");
  return { transcriptionModel: process.env.TRANSCRIPTION_MODEL || "gpt-4o-mini-transcribe", recognizedSample: true, text: result.text };
});
process.exitCode = failures ? 1 : 0;
