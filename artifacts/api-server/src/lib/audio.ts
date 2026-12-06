import { spawn } from "node:child_process";

/** Decode browser WebM/MP4 locally; uploads are never written to a database. */
export async function transcriptionFile(file: File): Promise<File> {
  if (/audio\/(?:wav|x-wav|wave)/i.test(file.type) || /\.wav$/i.test(file.name)) return file;
  const input = Buffer.from(await file.arrayBuffer());
  const output = await new Promise<Buffer>((resolve, reject) => {
    const process = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0",
      "-ar", "16000", "-ac", "1", "-f", "wav", "pipe:1"], { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let length = 0;
    const timeout = setTimeout(() => { process.kill("SIGKILL"); reject(new Error("Audio conversion timed out.")); }, 30_000);
    process.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > 50 * 1024 * 1024) { process.kill("SIGKILL"); reject(new Error("Converted audio is too large.")); }
      else chunks.push(chunk);
    });
    process.stderr.resume();
    process.stdin.on("error", () => {});
    process.on("error", error => { clearTimeout(timeout); reject(error); });
    process.on("close", code => {
      clearTimeout(timeout);
      if (code !== 0) reject(new Error("Audio format could not be decoded."));
      else resolve(Buffer.concat(chunks));
    });
    process.stdin.end(input);
  });
  return new File([new Uint8Array(output)], "recording.wav", { type: "audio/wav" });
}
