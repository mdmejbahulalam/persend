import { deleteOrganizationInput } from "@persend/shared";
import { Body, Controller, Delete, Get, HttpCode, Inject, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { createOrganizationInput, slug as slugSchema, updateOrganizationInput, type OrganizationResponse } from "@persend/shared";
import type { Response } from "express";
import type { z } from "zod";
import { OrganizationGuard, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, sendImage, storeImage, Zod } from "../common/http.js";
import { uploadLimits } from "../identity/me.controller.js";
import type { Storage } from "../providers/storage.js";
import { DATABASE, STORAGE } from "../tokens.js";
import { OrganizationsService } from "./organizations.service.js";


@ApiTags("organizations")
@Controller("organizations")
export class OrganizationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
  ) {}

  @Post() @RateLimit(10, 3600)
  async create(@Auth() auth: AuthContext, @Body(new Zod(createOrganizationInput)) body: z.output<typeof createOrganizationInput>) {
    if (!auth.emailVerified) fail(403, "EMAIL_NOT_VERIFIED", "Confirm your email first");
    const organization = await this.organizations.create(auth.userId, body);
    return { id: organization.id, slug: organization.slug };
  }

  @Get("slug-availability") @RateLimit(60, 60)
  async slugAvailability(@Query("slug") value: unknown) {
    const parsed = slugSchema.safeParse(value);
    if (!parsed.success) return { available: false };
    return { available: !(await this.db.platform.organization.findUnique({ where: { slug: parsed.data }, select: { id: true } })) };
  }

  @Get(":organizationId") @UseGuards(OrganizationGuard)
  async get(@Member() member: Membership): Promise<OrganizationResponse> {
    const o = await this.db.withTenant(member.organizationId, (tx) => tx.organization.findUniqueOrThrow({ where: { id: member.organizationId } }));
    return {
      id: o.id, name: o.name, slug: o.slug, description: o.description, sizeRange: o.sizeRange, timeZone: o.timeZone,
      defaultLocale: o.defaultLocale, hasLogo: o.logoKey !== null, updatedAt: o.updatedAt.toISOString(),
      membership: { memberId: member.memberId, permissions: [...member.permissions], roles: member.roles },
    };
  }

  @Patch(":organizationId") @HttpCode(204) @UseGuards(OrganizationGuard) @RequirePermission("organization.update")
  async update(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(updateOrganizationInput)) body: z.output<typeof updateOrganizationInput>) {
    const id = member.organizationId;
    if (body.slug) {
      const owner = await this.db.platform.organization.findUnique({ where: { slug: body.slug }, select: { id: true } });
      if (owner && owner.id !== id) fail(409, "SLUG_TAKEN", "That workspace URL is taken");
    }
    await this.db.withTenant(id, async (tx) => {
      await tx.organization.update({ where: { id }, data: body });
      await audit(tx, { organizationId: id, actorUserId: auth.userId, action: "organization.updated", metadata: { fields: Object.keys(body) } });
    });
  }

  @Put(":organizationId/logo") @HttpCode(204) @UseGuards(OrganizationGuard) @RequirePermission("organization.update")
  @UseInterceptors(FileInterceptor("file", uploadLimits))
  async logo(@Member() member: Membership, @UploadedFile() file?: Express.Multer.File) {
    const id = member.organizationId;
    const logoKey = await storeImage(this.storage, `org/${id}/logo`, file);
    const previous = await this.db.withTenant(id, async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({ where: { id } });
      await tx.organization.update({ where: { id }, data: { logoKey } });
      return before.logoKey;
    });
    if (previous) await this.storage.delete(previous);
  }

  @Get(":organizationId/logo") @UseGuards(OrganizationGuard)
  async getLogo(@Member() member: Membership, @Res() res: Response) {
    const o = await this.db.withTenant(member.organizationId, (tx) => tx.organization.findUniqueOrThrow({ where: { id: member.organizationId } }));
    await sendImage(this.storage, o.logoKey, res);
  }

  /** Soft delete: the workspace disappears for everyone; data is purged by a later retention job. */
  @Delete(":organizationId") @HttpCode(204) @UseGuards(OrganizationGuard) @RequirePermission("organization.delete")
  async remove(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(deleteOrganizationInput)) body: z.output<typeof deleteOrganizationInput>) {
    const id = member.organizationId;
    await this.db.withTenant(id, async (tx) => {
      const o = await tx.organization.findUniqueOrThrow({ where: { id } });
      if (o.slug !== body.confirmSlug) fail(400, "CONFIRMATION_MISMATCH", "Type the workspace URL exactly to confirm");
      await tx.organization.update({ where: { id }, data: { status: "DELETED", deletedAt: new Date() } });
      await audit(tx, { organizationId: id, actorUserId: auth.userId, action: "organization.deleted" });
    });
  }
}
