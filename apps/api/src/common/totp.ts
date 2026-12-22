// Time-based one-time codes (RFC 6238), as used by authenticator apps.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function newTotpSecret() {
  let bits = "";
  for (const byte of randomBytes(20)) bits += byte.toString(2).padStart(8, "0");
  return bits.match(/.{5}/g)!.map((b) => ALPHABET[parseInt(b, 2)]).join("");
}

export function totp(secret: string, step = Math.floor(Date.now() / 30_000)) {
  let bits = "";
  for (const c of secret) bits += ALPHABET.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = mac[mac.length - 1]! & 0xf;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** The time step a code belongs to, allowing for a clock 30 seconds out; null if it is wrong or already used. */
export function matchTotp(secret: string, code: string, lastStep: number | null) {
  const now = Math.floor(Date.now() / 30_000);
  for (const step of [now - 1, now, now + 1]) {
    const expected = totp(secret, step);
    if (code.length === 6 && timingSafeEqual(Buffer.from(code), Buffer.from(expected)) && step > (lastStep ?? 0)) return step;
  }
  return null;
}
