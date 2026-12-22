import { Body, Controller, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { emailInput, loginInput, registerInput, resetPasswordInput, verifyEmailInput, type ServerEnv } from "@persend/shared";
import type { CookieOptions, Response } from "express";
import type { z } from "zod";
import { COOKIES, Public, RateLimit } from "../common/guards.js";
import { type AppRequest, Zod } from "../common/http.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { ENV } from "../tokens.js";
import { ACCESS_SECONDS, AuthService, REFRESH_SECONDS } from "./auth.service.js";

export const clientOf = (req: AppRequest) => ({ ip: req.ip, userAgent: req.headers["user-agent"]?.slice(0, 300) });

const cookieOptions = (env: ServerEnv, extra: CookieOptions = {}): CookieOptions =>
  ({ httpOnly: true, sameSite: "lax", secure: env.NODE_ENV === "production", path: "/", ...extra });

export function sessionCookies(env: ServerEnv, res: Response, tokens: { access: string; refresh: string; csrf: string }) {
  res.cookie(COOKIES.access, tokens.access, cookieOptions(env, { maxAge: ACCESS_SECONDS * 1000 }));
  res.cookie(COOKIES.refresh, tokens.refresh, cookieOptions(env, { path: "/api/v1/auth", maxAge: REFRESH_SECONDS * 1000 }));
  res.cookie(COOKIES.csrf, tokens.csrf, cookieOptions(env, { httpOnly: false, maxAge: REFRESH_SECONDS * 1000 }));
}

@ApiTags("auth")
@Public()
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENV) private readonly env: ServerEnv,
  ) {}

  private cookie(extra: CookieOptions = {}): CookieOptions {
    return cookieOptions(this.env, extra);
  }

  private setCookies(res: Response, tokens: { access: string; refresh: string; csrf: string }) {
    sessionCookies(this.env, res, tokens);
  }

  private clearCookies(res: Response) {
    res.clearCookie(COOKIES.access, this.cookie());
    res.clearCookie(COOKIES.refresh, this.cookie({ path: "/api/v1/auth" }));
    res.clearCookie(COOKIES.csrf, this.cookie({ httpOnly: false }));
  }

  @Post("register") @HttpCode(202) @RateLimit(10, 3600)
  async register(@Body(new Zod(registerInput)) body: z.output<typeof registerInput>) {
    await this.auth.register(body);
    return { status: this.env.REQUIRE_EMAIL_VERIFICATION ? "check_email" : "sign_in" };
  }

  @Post("verify-email") @HttpCode(204) @RateLimit(20, 900)
  async verify(@Body(new Zod(verifyEmailInput)) body: z.output<typeof verifyEmailInput>) {
    await this.auth.verifyEmail(body.token, body.password);
  }

  @Post("resend-verification") @HttpCode(202) @RateLimit(5, 900)
  async resend(@Body(new Zod(emailInput)) body: z.output<typeof emailInput>) {
    await this.auth.resendVerification(body.email);
    return { status: "check_email" };
  }

  @Post("forgot-password") @HttpCode(202) @RateLimit(5, 900)
  async forgot(@Body(new Zod(emailInput)) body: z.output<typeof emailInput>) {
    await this.auth.forgotPassword(body.email);
    return { status: "check_email" };
  }

  @Post("reset-password") @HttpCode(204) @RateLimit(10, 900)
  async reset(@Body(new Zod(resetPasswordInput)) body: z.output<typeof resetPasswordInput>) {
    await this.auth.resetPassword(body.token, body.password);
    await this.realtime.revalidate();
  }

  @Post("login") @HttpCode(204) @RateLimit(20, 900)
  async login(@Body(new Zod(loginInput)) body: z.output<typeof loginInput>, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.setCookies(res, await this.auth.login(body.email, body.password, clientOf(req), body.code));
  }

  @Post("refresh") @HttpCode(204) @RateLimit(60, 900)
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.setCookies(res, await this.auth.refresh(req.cookies?.[COOKIES.refresh], clientOf(req)));
  }

  @Post("logout") @HttpCode(204)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[COOKIES.refresh]);
    await this.realtime.revalidate();
    this.clearCookies(res);
  }
}
