import { createHash, randomUUID } from "node:crypto";
import { Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiConsumes, ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { MAX_FILE_BYTES, type FileResponse } from "@persend/shared";
import type { Response } from "express";
import { OrganizationGuard, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership } from "../common/http.js";
import { imageType, mediaType, type Storage } from "../providers/storage.js";
import { DATABASE, STORAGE } from "../tokens.js";
import { fileInclude, FilesService } from "./files.service.js";

/** A display name only: it never reaches the file system. */
function safeName(original: string) {
  // Multipart parsers hand over names as latin1.
  const name = Buffer.from(original, "latin1").toString("utf8").replace(/[\u0000-\u001f\u007f\\/]+/g, "_").trim();
  return name.slice(-200) || "file";
}

import { Entitlements } from "../billing/entitlements.js";

@ApiTags("files")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/files")
export class FilesController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  @Get()
  async list(@Member() member: Membership, @Query("conversationId") conversationId?: string): Promise<FileResponse[]> {
    if (conversationId && !/^[0-9a-f-]{36}$/i.test(conversationId)) fail(400, "VALIDATION_FAILED", "Invalid conversation");
    const rows = await this.db.withTenant(member.organizationId, (tx) => tx.file.findMany({
      where: { AND: [this.files.visibleTo(member), conversationId ? { fileShares: { some: { conversationId } } } : {}] },
      include: fileInclude, orderBy: { createdAt: "desc" }, take: 100,
    }));
    return rows.map((f) => this.files.present(member, f));
  }

  @Post() @RequirePermission("file.upload") @RateLimit(60, 60)
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_FILE_BYTES, files: 1 } }))
  async upload(@Member() member: Membership, @UploadedFile() upload?: { buffer: Buffer; originalname: string; mimetype?: string }): Promise<FileResponse> {
    if (!upload?.buffer.length) fail(400, "FILE_REQUIRED", "Choose a file to upload");
    const { organizationId } = member;
    const image = imageType(upload.buffer);
    // Anything that is not a recognised image is only ever downloaded, whatever it claims to be.
    const media = mediaType(upload.buffer, upload.mimetype);
    const mimeType = image ? (image === "jpg" ? "image/jpeg" : `image/${image}`) : (media ?? "application/octet-stream");
    const storageKey = `org/${organizationId}/files/${randomUUID()}`;
    await this.db.withTenant(organizationId, (tx) => this.entitlements.assertStorage(tx, upload.buffer.length));
    await this.storage.put(storageKey, upload.buffer);
    const row = await this.db.withTenant(organizationId, (tx) => tx.file.create({
      data: {
        organizationId, uploaderId: member.memberId, name: safeName(upload.originalname), mimeType, storageKey,
        sizeBytes: upload.buffer.length, checksumSha256: createHash("sha256").update(upload.buffer).digest("hex"), status: "READY",
      },
      include: fileInclude,
    }));
    return this.files.present(member, row);
  }

  /** Every download is authorized; there are no public or long-lived file URLs. */
  @Get(":fileId/content")
  async content(@Member() member: Membership, @Param("fileId", ParseUUIDPipe) fileId: string, @Res() res: Response) {
    const file = await this.db.withTenant(member.organizationId, (tx) => tx.file.findFirst({ where: { AND: [{ id: fileId }, this.files.visibleTo(member)] } }));
    const data = file && (await this.storage.get(file.storageKey));
    if (!file || !data) fail(404, "NOT_FOUND", "File not found");
    const inline = /^(image|audio|video)\//.test(file.mimeType);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, escape)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Cache-Control", "private, no-store");
    res.send(data);
  }

  @Delete(":fileId") @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Member() member: Membership, @Param("fileId", ParseUUIDPipe) fileId: string) {
    const { organizationId } = member;
    const key = await this.db.withTenant(organizationId, async (tx) => {
      // Administrators may delete a file they cannot open.
      const where = member.permissions.has("file.manage") ? { id: fileId, deletedAt: null } : { AND: [{ id: fileId }, this.files.visibleTo(member)] };
      const file = await tx.file.findFirst({ where });
      if (!file) fail(404, "NOT_FOUND", "File not found");
      if (file.uploaderId !== member.memberId && !member.permissions.has("file.manage")) fail(403, "FORBIDDEN", "You don't have permission to do that");
      await tx.file.update({ where: { id: fileId }, data: { deletedAt: new Date(), status: "DELETED" } });
      await tx.fileShare.deleteMany({ where: { fileId } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "file.deleted", targetType: "file", targetId: fileId });
      return file.storageKey;
    });
    await this.storage.delete(key);
  }
}
