import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { DocumentStoreError } from "./document-store";
export function encodeSubscription(value: unknown, secret = process.env.WEB_PUSH_PRIVATE_KEY): string {
  if (!secret) throw new DocumentStoreError("Push notifications are not set up yet.", 503);
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", createHash("sha256").update(secret).digest(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}
export function decodeSubscription(value: string, key = process.env.WEB_PUSH_PRIVATE_KEY): unknown {
  if (!key) throw new Error("Push is not configured");
  const bytes = Buffer.from(value, "base64url"), decipher = createDecipheriv("aes-256-gcm", createHash("sha256").update(key).digest(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
}
