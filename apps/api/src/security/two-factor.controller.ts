import { Body, Controller, HttpCode, Inject, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { verify } from "@node-rs/argon2";
import type { Database } from "@persend/database";
import { type ServerEnv, twoFactorDisableInput, twoFactorEnableInput, twoFactorPasswordInput, type TwoFactorSetup } from "@persend/shared";
import type { z } from "zod";
import { RateLimit } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Zod } from "../common/http.js";
import { open, seal } from "../common/secrets.js";
import { matchTotp, newTotpSecret } from "../common/totp.js";
import { DATABASE, ENV } from "../tokens.js";
import { newRecoveryCodes, recoveryDigest, TwoFactorService } from "./two-factor.service.js";

@ApiTags("me")
@Controller("me/two-factor")
export class TwoFactorController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(TwoFactorService) private readonly twoFactor: TwoFactorService,
  ) {}

  private async user(userId: string, password: string) {
    const user = await this.db.platform.user.findUniqueOrThrow({ where: { id: userId } });
    // Accounts created by single sign-on have no password to ask for.
    if (user.passwordHash && !(await verify(user.passwordHash, password))) fail(400, "WRONG_PASSWORD", "Your password is incorrect");
    return user;
  }

  @Post("setup") @HttpCode(200) @RateLimit(10, 900)
  async setup(@Auth() auth: AuthContext, @Body(new Zod(twoFactorPasswordInput)) body: z.output<typeof twoFactorPasswordInput>): Promise<TwoFactorSetup> {
    const user = await this.user(auth.userId, body.password);
    if (user.twoFactorEnabledAt) fail(409, "ALREADY_ENABLED", "Two-factor sign-in is already on");
    const secret = newTotpSecret();
    await this.db.platform.user.update({ where: { id: user.id }, data: { twoFactorSecret: seal(this.env, secret) } });
    return { secret, otpauthUrl: `otpauth://totp/PerSend:${encodeURIComponent(user.email)}?secret=${secret}&issuer=PerSend` };
  }

  @Post("enable") @HttpCode(200) @RateLimit(10, 900)
  async enable(@Auth() auth: AuthContext, @Body(new Zod(twoFactorEnableInput)) body: z.output<typeof twoFactorEnableInput>) {
    const user = await this.db.platform.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!user.twoFactorSecret || user.twoFactorEnabledAt) fail(409, "NOT_PENDING", "Start the setup again");
    const step = matchTotp(open(this.env, user.twoFactorSecret), body.code, null);
    if (step === null) fail(400, "WRONG_CODE", "That code isn't right. Check your device's clock.");
    const recoveryCodes = newRecoveryCodes();
    await this.db.platform.user.update({
      where: { id: user.id }, data: { twoFactorEnabledAt: new Date(), twoFactorLastStep: step, twoFactorRecovery: recoveryCodes.map(recoveryDigest) },
    });
    // Other sessions were made without a second factor.
    await this.db.platform.userSession.updateMany({ where: { userId: user.id, revokedAt: null, id: { not: auth.sessionId } }, data: { revokedAt: new Date(), revokedReason: "two_factor_enabled" } });
    await audit(this.db.platform, { actorUserId: user.id, action: "user.two_factor_enabled" });
    return { recoveryCodes };
  }

  @Post("disable") @HttpCode(204) @RateLimit(10, 900)
  async disable(@Auth() auth: AuthContext, @Body(new Zod(twoFactorDisableInput)) body: z.output<typeof twoFactorDisableInput>) {
    await this.user(auth.userId, body.password);
    if (!(await this.twoFactor.consume(auth.userId, body.code))) fail(400, "WRONG_CODE", "That code isn't right");
    await this.db.platform.user.update({ where: { id: auth.userId }, data: { twoFactorSecret: null, twoFactorEnabledAt: null, twoFactorRecovery: [], twoFactorLastStep: null } });
    await audit(this.db.platform, { actorUserId: auth.userId, action: "user.two_factor_disabled" });
  }
}
