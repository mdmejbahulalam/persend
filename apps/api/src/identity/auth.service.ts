import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import type { Database } from "@persend/database";
import type { ServerEnv } from "@persend/shared";
import { SignJWT } from "jose";
import { fail } from "../common/http.js";
import type { Mailer } from "../providers/mail.js";
import { DATABASE, ENV, MAILER } from "../tokens.js";

export const ACCESS_SECONDS = 15 * 60;
export const REFRESH_SECONDS = 30 * 24 * 60 * 60;
const VERIFY_HOURS = 24;
const RESET_HOURS = 1;
const MAX_FAILURES = 10;
const LOCK_MINUTES = 15;
/** Another tab may present the token we rotated a moment ago; that is not theft. */
const REUSE_GRACE_MS = 10_000;

export const newToken = () => randomBytes(32).toString("base64url");
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const later = (ms: number) => new Date(Date.now() + ms);

export interface Client {
  device?: { platform: string; name?: string };
  ip?: string;
  userAgent?: string;
}

import { TwoFactorService } from "../security/two-factor.service.js";
import { platformSettings } from "../platform/settings.js";

@Injectable()
export class AuthService {
  private readonly secret: Uint8Array;
  private readonly decoy = hash("a-password-nobody-has");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(MAILER) private readonly mail: Mailer,
    @Inject(TwoFactorService) private readonly twoFactor: TwoFactorService,
  ) {
    this.secret = new TextEncoder().encode(env.JWT_SECRET);
  }

  link(path: string) {
    return `${new URL(this.env.WEB_ORIGIN).origin}${path}`;
  }

  async register(input: { fullName: string; email: string; password: string }) {
    // Closed sign-ups still let invited people make their account.
    if (!(await platformSettings(this.db)).registrationOpen) {
      const invited = await this.db.platform.organizationInvitation.count({ where: { email: input.email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } });
      if (!invited) fail(403, "REGISTRATION_CLOSED", "New sign-ups are closed. Ask for an invitation.");
    }
    const passwordHash = await hash(input.password);
    const existing = await this.db.platform.user.findUnique({ where: { email: input.email } });
    if (existing) {
      // Same response either way, so the form cannot be used to discover accounts.
      if (existing.emailVerifiedAt) {
        this.mail.send({ to: input.email, subject: "You already have a PerSend account",
          text: `Sign in: ${this.link("/login")}\nForgot your password? ${this.link("/forgot-password")}` });
      } else {
        await this.forgotPassword(input.email);
      }
      return;
    }
    const user = await this.db.platform.user.create({
      data: { email: input.email, passwordHash, profile: { create: { fullName: input.fullName } } },
    });
    if (this.env.REQUIRE_EMAIL_VERIFICATION) await this.sendVerification(user);
    else await this.db.platform.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  }

  private async issueToken(userId: string, purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET", hours: number) {
    const token = newToken();
    await this.db.platform.verificationToken.deleteMany({ where: { userId, purpose } });
    await this.db.platform.verificationToken.create({
      data: { userId, purpose, tokenHash: digest(token), expiresAt: later(hours * 3_600_000) },
    });
    return token;
  }

  private async sendVerification(user: { id: string; email: string }) {
    const token = await this.issueToken(user.id, "EMAIL_VERIFICATION", VERIFY_HOURS);
    this.mail.send({ to: user.email, subject: "Confirm your email for PerSend",
      text: `Confirm your address (valid ${VERIFY_HOURS} hours):\n${this.link(`/verify-email?token=${token}`)}\n\nIf you didn't sign up, ignore this email.` });
  }

  async resendVerification(email: string) {
    const user = await this.db.platform.user.findUnique({ where: { email } });
    if (user && !user.emailVerifiedAt) await this.sendVerification(user);
  }

  private async findToken(token: string, purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET") {
    const row = await this.db.platform.verificationToken.findUnique({ where: { tokenHash: digest(token) }, include: { user: true } });
    if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt < new Date()) {
      fail(400, "LINK_EXPIRED", "This link has expired or was already used");
    }
    return row;
  }

  /** The password is required so that nobody can get a stranger to activate an account for them. */
  async verifyEmail(token: string, password: string) {
    const row = await this.findToken(token, "EMAIL_VERIFICATION");
    if (!row.user.passwordHash || !(await verify(row.user.passwordHash, password))) {
      fail(400, "WRONG_PASSWORD", "That password doesn't match this account");
    }
    await this.db.platform.$transaction([
      this.db.platform.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } }),
      this.db.platform.verificationToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
    ]);
  }

  async forgotPassword(email: string) {
    const user = await this.db.platform.user.findUnique({ where: { email } });
    if (!user || user.status !== "ACTIVE") return;
    const token = await this.issueToken(user.id, "PASSWORD_RESET", RESET_HOURS);
    this.mail.send({ to: user.email, subject: "Reset your PerSend password",
      text: `Choose a new password (valid ${RESET_HOURS} hour):\n${this.link(`/reset-password?token=${token}`)}\n\nIf you didn't ask for this, ignore this email.` });
  }

  async resetPassword(token: string, password: string) {
    const row = await this.findToken(token, "PASSWORD_RESET");
    const passwordHash = await hash(password);
    await this.db.platform.$transaction([
      this.db.platform.user.update({
        where: { id: row.userId },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null, emailVerifiedAt: row.user.emailVerifiedAt ?? new Date() },
      }),
      this.db.platform.verificationToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      this.db.platform.userSession.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "password_reset" } }),
    ]);
  }

  async login(email: string, password: string, client: Client, code?: string) {
    const user = await this.db.platform.user.findUnique({ where: { email } });
    const locked = Boolean(user?.lockedUntil && user.lockedUntil > new Date());
    const valid = await verify(user?.passwordHash ?? (await this.decoy), password);
    let ok = Boolean(user?.passwordHash) && valid && !locked && user!.status === "ACTIVE";
    // Asked for only once the password is right, and a wrong code counts like a wrong password.
    if (ok && user!.twoFactorEnabledAt) {
      if (!code) fail(401, "TWO_FACTOR_REQUIRED", "Enter the code from your authenticator app");
      ok = await this.twoFactor.consume(user!.id, code);
    }
    await this.db.platform.loginEvent.create({
      data: { userId: user?.id, email, success: ok, ipAddress: client.ip, userAgent: client.userAgent,
        failureReason: ok ? null : locked ? "locked" : "invalid_credentials" },
    });
    if (!ok) {
      if (user && !locked) {
        const updated = await this.db.platform.user.update({ where: { id: user.id }, data: { failedLoginCount: { increment: 1 } } });
        if (updated.failedLoginCount >= MAX_FAILURES) {
          await this.db.platform.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: later(LOCK_MINUTES * 60_000) } });
        }
      }
      fail(401, "INVALID_CREDENTIALS", valid && user?.twoFactorEnabledAt && !locked ? "That code isn't right" : "Invalid email or password");
    }
    if (!user!.emailVerifiedAt) {
      if (this.env.REQUIRE_EMAIL_VERIFICATION) fail(403, "EMAIL_NOT_VERIFIED", "Confirm your email before signing in");
      // Accounts made while confirmation was still on.
      await this.db.platform.user.update({ where: { id: user!.id }, data: { emailVerifiedAt: new Date() } });
    }
    await this.db.platform.user.update({ where: { id: user!.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    return this.startSession(user!.id, client);
  }

  async startSession(userId: string, client: Client, ssoOrganizationId?: string) {
    const device = client.device && (await this.db.platform.userDevice.create({ data: { userId, platform: client.device.platform, name: client.device.name } }));
    const session = await this.db.platform.userSession.create({
      data: { userId, ssoOrganizationId, deviceId: device?.id, ipAddress: client.ip, userAgent: client.userAgent, expiresAt: later(REFRESH_SECONDS * 1000) },
    });
    return this.issueSessionTokens(userId, session.id);
  }

  private async issueSessionTokens(userId: string, sessionId: string) {
    const refresh = newToken();
    await this.db.platform.refreshToken.create({
      data: { sessionId, tokenHash: digest(refresh), expiresAt: later(REFRESH_SECONDS * 1000) },
    });
    const access = await new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: "HS256" }).setSubject(userId).setIssuedAt().setExpirationTime(`${ACCESS_SECONDS}s`)
      .sign(this.secret);
    return { access, refresh, csrf: newToken() };
  }

  async refresh(token: string | undefined, client: Client) {
    const expired = () => fail(401, "UNAUTHENTICATED", "Sign in to continue");
    if (!token) expired();
    const row = await this.db.platform.refreshToken.findUnique({
      where: { tokenHash: digest(token!) }, include: { session: { include: { user: true } } },
    });
    if (!row || row.expiresAt < new Date() || row.session.revokedAt || row.session.user.status !== "ACTIVE") expired();
    // Claim atomically: of two concurrent requests only one rotates.
    const claimed = await this.db.platform.refreshToken.updateMany({ where: { id: row!.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count === 0) {
      const used = await this.db.platform.refreshToken.findUniqueOrThrow({ where: { id: row!.id } });
      if (Date.now() - used.usedAt!.getTime() < REUSE_GRACE_MS) fail(409, "REFRESH_IN_PROGRESS", "Retry the request");
      await this.revoke(row!.sessionId, "refresh_token_reuse");
      expired();
    }
    await this.db.platform.userSession.update({
      where: { id: row!.sessionId },
      data: { lastUsedAt: new Date(), ipAddress: client.ip, expiresAt: later(REFRESH_SECONDS * 1000) },
    });
    return this.issueSessionTokens(row!.session.userId, row!.sessionId);
  }

  async revoke(sessionId: string, reason: string) {
    await this.db.platform.userSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } });
  }

  async logout(refreshToken: string | undefined) {
    if (!refreshToken) return;
    const row = await this.db.platform.refreshToken.findUnique({ where: { tokenHash: digest(refreshToken) } });
    if (row) await this.revoke(row.sessionId, "logout");
  }

  async changePassword(userId: string, currentSessionId: string, current: string, next: string) {
    const user = await this.db.platform.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.passwordHash || !(await verify(user.passwordHash, current))) fail(400, "WRONG_PASSWORD", "Your current password is incorrect");
    await this.db.platform.user.update({ where: { id: userId }, data: { passwordHash: await hash(next) } });
    await this.db.platform.userSession.updateMany({
      where: { userId, revokedAt: null, id: { not: currentSessionId } }, data: { revokedAt: new Date(), revokedReason: "password_changed" },
    });
  }
}
