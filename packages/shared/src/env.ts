import { z } from "zod";

export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.url().default("http://localhost:3000"),
  JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
  SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
  /** Sends mail over HTTPS through Resend instead of SMTP, for hosts that block SMTP ports. */
  RESEND_API_KEY: z.preprocess((v) => v || undefined, z.string().startsWith("re_").optional()),
  MAIL_FROM: z.string().default("PerSend <no-reply@localhost>"),
  CONTACT_EMAIL: z.email().optional(),
  UPLOAD_DIR: z.string().optional(),
  /** Video server for meetings. All three, or meetings are off. Browsers connect to LIVEKIT_URL. */
  LIVEKIT_URL: z.url({ protocol: /^wss?$/ }).optional(),
  LIVEKIT_API_KEY: z.string().min(3).optional(),
  LIVEKIT_API_SECRET: z.string().min(32, "must be at least 32 characters").optional(),
  /** Proxies in front of the API whose X-Forwarded-For entry is believed. See DEPLOYMENT_GUIDE. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
  /** Online payments. Both, or nothing can be bought. */
  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(test|live)_/, "must be a Stripe secret key").optional(),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_").optional(),
  /** Encrypts stored secrets. Without it the key is derived from JWT_SECRET, which then must not change. */
  ENCRYPTION_KEY: z.preprocess((v) => v || undefined, z.string().min(32).optional()),
  /** Lets identity providers and webhooks be on private addresses. Development and tests only. */
  ALLOW_PRIVATE_URLS: z.stringbool().default(false),
  /** Firebase service account key file, for push notifications to native apps. */
  FCM_SERVICE_ACCOUNT_FILE: z.preprocess((v) => v || undefined, z.string().optional()),
  /** Where single sign-on hands a native app back to. */
  NATIVE_REDIRECT_URI: z.string().regex(/^[a-z][a-z0-9+.-]*:\/\/[\w./-]+$/).default("persend://sso"),
  /**
   * Off lets people sign in without proving they own their address, so anyone can register as anyone.
   * For closed testing before a mail domain exists.
   */
  REQUIRE_EMAIL_VERIFICATION: z.stringbool().default(true),
  RATE_LIMIT_DISABLED: z.stringbool().default(false),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** Fails at startup, naming the bad variables without printing their values. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const present = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ""));
  const result = serverEnvSchema.safeParse(present);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration — ${problems}`);
  }
  const env = result.data;
  const video = [env.LIVEKIT_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET].filter(Boolean).length;
  if (video > 0 && video < 3) throw new Error("Invalid environment configuration — LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET go together");
  if (Boolean(env.STRIPE_SECRET_KEY) !== Boolean(env.STRIPE_WEBHOOK_SECRET)) {
    throw new Error("Invalid environment configuration — STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET go together");
  }
  // Nobody is charged real money from a development machine.
  if (env.NODE_ENV !== "production" && env.STRIPE_SECRET_KEY?.includes("_live_")) {
    throw new Error("Invalid environment configuration — STRIPE_SECRET_KEY: use a test-mode key outside production");
  }
  if (env.NODE_ENV === "production") {
    if (!env.SMTP_URL && !env.RESEND_API_KEY) throw new Error("Invalid environment configuration — SMTP_URL or RESEND_API_KEY: required in production");
    if (env.ALLOW_PRIVATE_URLS) throw new Error("Invalid environment configuration — ALLOW_PRIVATE_URLS: not allowed in production");
    if (env.RATE_LIMIT_DISABLED) throw new Error("Invalid environment configuration — RATE_LIMIT_DISABLED: not allowed in production");
  }
  return env;
}
