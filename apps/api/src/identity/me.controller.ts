import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { changePasswordInput, profileInput, statusInput, type LoginEventResponse, type MeResponse, type SessionResponse } from "@persend/shared";
import type { Response } from "express";
import type { z } from "zod";
import { RateLimit } from "../common/guards.js";
import { Auth, type AuthContext, fail, sendImage, storeImage, Zod } from "../common/http.js";
import { MAX_IMAGE_BYTES, type Storage } from "../providers/storage.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE, STORAGE } from "../tokens.js";
import { AuthService } from "./auth.service.js";

export const uploadLimits = { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } };

import { liveStatus } from "../messaging/messaging.service.js";

@ApiTags("me")
@Controller("me")
export class MeController {
  constructor(
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(AuthService) private readonly authService: AuthService,
  ) {}

  @Get()
  async me(@Auth() auth: AuthContext): Promise<MeResponse> {
    const user = await this.db.platform.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: {
        profile: true, presence: true,
        members: {
          where: { status: "ACTIVE", organization: { status: "ACTIVE" } },
          include: { organization: true }, orderBy: { joinedAt: "asc" },
        },
      },
    });
    const profile = user.profile!;
    return {
      user: {
        id: user.id, email: user.email, emailVerified: user.emailVerifiedAt !== null, isPlatformAdmin: user.isPlatformAdmin, twoFactorEnabled: user.twoFactorEnabledAt !== null,
        fullName: profile.fullName, phone: profile.phone, timeZone: profile.timeZone, locale: profile.locale,
        about: profile.about, hasAvatar: profile.avatarKey !== null, updatedAt: profile.updatedAt.toISOString(),
        status: ((s) => (s === "OFFLINE" || !s ? null : s))(liveStatus(user.presence)?.status),
        customText: liveStatus(user.presence)?.customText ?? null,
        statusEmoji: liveStatus(user.presence)?.emoji ?? null,
      },
      organizations: user.members.map(({ organization: o }) => ({ id: o.id, name: o.name, slug: o.slug, hasLogo: o.logoKey !== null })),
    };
  }

  @Patch("profile") @HttpCode(204)
  async profile(@Auth() auth: AuthContext, @Body(new Zod(profileInput)) body: z.output<typeof profileInput>) {
    await this.db.platform.userProfile.update({ where: { userId: auth.userId }, data: body });
  }

  @Put("status") @HttpCode(204)
  async status(@Auth() auth: AuthContext, @Body(new Zod(statusInput)) body: z.output<typeof statusInput>) {
    const data = {
      status: body.status, customText: body.customText ?? null, emoji: body.emoji ?? null,
      expiresAt: body.clearAfterMinutes ? new Date(Date.now() + body.clearAfterMinutes * 60_000) : null,
    };
    await this.db.platform.userStatusState.upsert({ where: { userId: auth.userId }, create: { userId: auth.userId, ...data }, update: data });
    await this.realtime.statusChanged(auth.userId);
  }

  @Put("avatar") @HttpCode(204) @UseInterceptors(FileInterceptor("file", uploadLimits))
  async setAvatar(@Auth() auth: AuthContext, @UploadedFile() file?: Express.Multer.File) {
    const key = await storeImage(this.storage, `users/${auth.userId}`, file);
    await this.replaceAvatar(auth.userId, key);
  }

  @Delete("avatar") @HttpCode(204)
  async removeAvatar(@Auth() auth: AuthContext) {
    await this.replaceAvatar(auth.userId, null);
  }

  private async replaceAvatar(userId: string, avatarKey: string | null) {
    const before = await this.db.platform.userProfile.findUniqueOrThrow({ where: { userId } });
    await this.db.platform.userProfile.update({ where: { userId }, data: { avatarKey } });
    if (before.avatarKey) await this.storage.delete(before.avatarKey);
  }

  @Get("avatar")
  async avatar(@Auth() auth: AuthContext, @Res() res: Response) {
    const profile = await this.db.platform.userProfile.findUnique({ where: { userId: auth.userId } });
    await sendImage(this.storage, profile?.avatarKey, res);
  }

  @Post("password") @HttpCode(204) @RateLimit(10, 900)
  async password(@Auth() auth: AuthContext, @Body(new Zod(changePasswordInput)) body: z.output<typeof changePasswordInput>) {
    await this.authService.changePassword(auth.userId, auth.sessionId, body.currentPassword, body.newPassword);
    await this.realtime.revalidate(auth.userId);
  }

  @Get("sessions")
  async sessions(@Auth() auth: AuthContext): Promise<SessionResponse[]> {
    const rows = await this.db.platform.userSession.findMany({
      where: { userId: auth.userId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastUsedAt: "desc" },
    });
    return rows.map((s) => ({
      id: s.id, userAgent: s.userAgent, ipAddress: s.ipAddress, current: s.id === auth.sessionId,
      lastUsedAt: s.lastUsedAt.toISOString(), createdAt: s.createdAt.toISOString(),
    }));
  }

  @Delete("sessions/:sessionId") @HttpCode(204)
  async revoke(@Auth() auth: AuthContext, @Param("sessionId", ParseUUIDPipe) sessionId: string) {
    const session = await this.db.platform.userSession.findFirst({ where: { id: sessionId, userId: auth.userId } });
    if (!session) fail(404, "NOT_FOUND", "Session not found");
    await this.authService.revoke(sessionId, "revoked_by_user");
    await this.realtime.revalidate(auth.userId);
  }

  @Get("login-history")
  async history(@Auth() auth: AuthContext): Promise<LoginEventResponse[]> {
    const rows = await this.db.platform.loginEvent.findMany({ where: { userId: auth.userId }, orderBy: { createdAt: "desc" }, take: 20 });
    return rows.map((e) => ({ id: e.id, success: e.success, ipAddress: e.ipAddress, userAgent: e.userAgent, createdAt: e.createdAt.toISOString() }));
  }
}
