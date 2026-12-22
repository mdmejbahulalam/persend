// What a native app sends that a browser does not.
import { z } from "zod";
import { loginInput } from "./contracts.js";
import { totpCode } from "./security.js";

export const deviceInput = z.strictObject({ platform: z.enum(["ios", "android", "desktop"]), name: z.string().trim().max(60).optional() });
export const tokenLoginInput = loginInput.extend({ device: deviceInput });
export const refreshTokenInput = z.strictObject({ refreshToken: z.string().min(20).max(200) });
export const ssoTokenInput = z.strictObject({
  ticket: z.string().min(20).max(2000),
  /** The secret whose SHA-256 was sent as app_challenge when sign-in started. */
  verifier: z.string().regex(/^[\w.~-]{43,128}$/),
  code: totpCode.optional(),
  device: deviceInput,
});
export const pushTokenInput = z.strictObject({ pushToken: z.string().min(10).max(4096).nullable() });

export interface TokenResponse { accessToken: string; refreshToken: string; tokenType: "Bearer"; expiresIn: number }
export interface PushRegistrationResponse { pushAvailable: boolean }
