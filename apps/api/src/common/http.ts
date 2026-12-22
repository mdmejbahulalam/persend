import { HttpException, type PipeTransform, createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Database, TenantTransaction } from "@persend/database";
import type { Permission } from "@persend/shared";
import type { Request, Response } from "express";
import type { z } from "zod";
import { contentTypeFor, imageType, MAX_IMAGE_BYTES, type Storage } from "../providers/storage.js";

export interface AuthContext {
  userId: string;
  sessionId: string;
  email: string;
  emailVerified: boolean;
  twoFactor: boolean;
  ssoOrganizationId: string | null;
}
export interface Membership {
  organizationId: string;
  memberId: string;
  permissions: Set<Permission>;
  roles: string[];
}
export type AppRequest = Request & { id?: string; auth?: AuthContext; membership?: Membership };

export function fail(status: number, code: string, message: string, details?: unknown): never {
  throw new HttpException({ code, message, details }, status);
}

export class Zod<S extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: S) {}
  transform(value: unknown): z.output<S> {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) {
      fail(400, "VALIDATION_FAILED", "Check the highlighted fields",
        result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
    }
    return result.data;
  }
}

const fromRequest = <K extends "auth" | "membership">(key: K) =>
  createParamDecorator((_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<AppRequest>()[key]);
export const Auth = fromRequest("auth");
export const Member = fromRequest("membership");

export async function audit(
  tx: TenantTransaction | Database["platform"],
  entry: { organizationId?: string; actorUserId?: string; action: string; targetType?: string; targetId?: string; metadata?: object },
): Promise<void> {
  await tx.auditLog.create({ data: entry });
}

/** Validates and stores an uploaded image, returning its storage key. */
export async function storeImage(storage: Storage, prefix: string, file?: { buffer: Buffer }) {
  if (!file) fail(400, "FILE_REQUIRED", "Choose an image to upload");
  if (file.buffer.length > MAX_IMAGE_BYTES) fail(413, "FILE_TOO_LARGE", "Images must be 1 MB or smaller");
  const type = imageType(file.buffer);
  if (!type) fail(400, "UNSUPPORTED_IMAGE", "Use a PNG, JPEG or WebP image");
  const key = `${prefix}/${crypto.randomUUID()}.${type}`;
  await storage.put(key, file.buffer);
  return key;
}

export async function sendImage(storage: Storage, key: string | null | undefined, res: Response) {
  const data = key ? await storage.get(key) : null;
  if (!key || !data) fail(404, "NOT_FOUND", "Image not found");
  res.setHeader("Content-Type", contentTypeFor(key));
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(data);
}
