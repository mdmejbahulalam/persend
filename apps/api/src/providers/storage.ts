import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

/** Object storage boundary. Phase 3 adds the S3 implementation with signed URLs. */
export interface Storage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

export function localStorage(root: string): Storage {
  const path = (key: string) => {
    const full = resolve(root, key);
    if (!full.startsWith(resolve(root) + sep)) throw new Error("invalid storage key");
    return full;
  };
  return {
    async put(key, data) {
      await mkdir(dirname(path(key)), { recursive: true });
      await writeFile(path(key), data);
    },
    get: (key) => readFile(path(key)).catch(() => null),
    delete: (key) => rm(path(key), { force: true }),
  };
}

export const MAX_IMAGE_BYTES = 1024 * 1024;

/** Type comes from the file's own bytes, never from the client's claim. SVG is deliberately excluded. */
export function imageType(data: Buffer): "png" | "jpg" | "webp" | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpg";
  if (data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}
/**
 * Sound and video that browsers can play, recognised from their first bytes. A container can hold
 * either, so the sender's claim only chooses between the two.
 */
export function mediaType(data: Buffer, claimed = ""): string | null {
  const kind = claimed.startsWith("audio/") ? "audio" : "video";
  if (data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return `${kind}/webm`;
  if (data.toString("ascii", 4, 8) === "ftyp") return `${kind}/mp4`;
  if (data.toString("ascii", 0, 4) === "OggS") return `${kind}/ogg`;
  return null;
}
export const contentTypeFor = (key: string) =>
  key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg";
