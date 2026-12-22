// Sign-in for apps that have no browser cookies: the same sessions, carried as bearer tokens.
import { Body, Controller, HttpCode, Inject, Post, Put, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { pushTokenInput, type PushRegistrationResponse, refreshTokenInput, tokenLoginInput, type TokenResponse } from "@persend/shared";
import type { z } from "zod";
import { Public, RateLimit } from "../common/guards.js";
import { Auth, type AppRequest, type AuthContext, fail, Zod } from "../common/http.js";
import { clientOf } from "../identity/auth.controller.js";
import { ACCESS_SECONDS, AuthService } from "../identity/auth.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE } from "../tokens.js";
import { PushService } from "./push.service.js";

export const tokenResponse = (tokens: { access: string; refresh: string }): TokenResponse =>
  ({ accessToken: tokens.access, refreshToken: tokens.refresh, tokenType: "Bearer", expiresIn: ACCESS_SECONDS });

@ApiTags("auth")
@Public()
@Controller("auth/token")
export class TokenController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(RealtimeService) private readonly realtime: RealtimeService) {}

  @Post() @HttpCode(200) @RateLimit(20, 900)
  async signIn(@Body(new Zod(tokenLoginInput)) body: z.output<typeof tokenLoginInput>, @Req() req: AppRequest): Promise<TokenResponse> {
    return tokenResponse(await this.auth.login(body.email, body.password, { ...clientOf(req), device: body.device }, body.code));
  }

  /** Each refresh token works once; keep the new one. */
  @Post("refresh") @HttpCode(200) @RateLimit(60, 900)
  async refresh(@Body(new Zod(refreshTokenInput)) body: z.output<typeof refreshTokenInput>, @Req() req: AppRequest): Promise<TokenResponse> {
    return tokenResponse(await this.auth.refresh(body.refreshToken, clientOf(req)));
  }

  @Post("revoke") @HttpCode(204)
  async revoke(@Body(new Zod(refreshTokenInput)) body: z.output<typeof refreshTokenInput>) {
    await this.auth.logout(body.refreshToken);
    await this.realtime.revalidate();
  }
}

@ApiTags("me")
@Controller("me/device")
export class DeviceController {
  constructor(@Inject(DATABASE) private readonly db: Database, @Inject(PushService) private readonly push: PushService) {}

  @Put("push-token") @HttpCode(200)
  async pushToken(@Auth() auth: AuthContext, @Body(new Zod(pushTokenInput)) body: z.output<typeof pushTokenInput>): Promise<PushRegistrationResponse> {
    const session = await this.db.platform.userSession.findUniqueOrThrow({ where: { id: auth.sessionId } });
    if (!session.deviceId) fail(409, "NOT_A_DEVICE", "Only a signed-in app can register for push notifications");
    // A phone that changes hands keeps its token; only its latest owner may receive on it.
    if (body.pushToken) await this.db.platform.userDevice.updateMany({ where: { pushToken: body.pushToken }, data: { pushToken: null } });
    await this.db.platform.userDevice.update({ where: { id: session.deviceId }, data: { pushToken: body.pushToken, lastSeenAt: new Date() } });
    return { pushAvailable: this.push.available };
  }
}
