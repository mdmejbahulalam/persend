// Values we must be able to read back (authenticator seeds, provider and webhook secrets) are encrypted at rest.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { ServerEnv } from "@persend/shared";

const keyOf = (env: ServerEnv) => createHash("sha256").update(`persend-secrets:${env.ENCRYPTION_KEY ?? env.JWT_SECRET}`).digest();

export function seal(env: ServerEnv, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyOf(env), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function open(env: ServerEnv, sealed: string) {
  const [, iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", keyOf(env), iv!);
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(data!), decipher.final()]).toString("utf8");
}
