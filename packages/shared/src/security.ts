// Sign-in security, organization policy, data lifecycle and integrations.
import { z } from "zod";

export const totpCode = z.string().trim().regex(/^([0-9]{6}|[a-z0-9]{5}-[a-z0-9]{5})$/i, "Enter the 6-digit code or a recovery code");
export const twoFactorPasswordInput = z.strictObject({ password: z.string().max(128) });
export const twoFactorEnableInput = z.strictObject({ code: totpCode });
export const twoFactorDisableInput = z.strictObject({ password: z.string().max(128), code: totpCode });

export const policyInput = z.strictObject({ requireTwoFactor: z.boolean(), requireSso: z.boolean() });
export const ssoInput = z.strictObject({
  issuer: z.url({ protocol: /^https?$/ }).max(300),
  clientId: z.string().trim().min(1).max(300),
  /** Left empty to keep the stored one. */
  clientSecret: z.string().max(500).default(""),
  autoJoin: z.boolean(),
});
export const domainInput = z.strictObject({
  domain: z.string().trim().toLowerCase().regex(/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, "Enter a domain such as example.com"),
});

const days = z.number().int().min(1).max(3650).nullable();
export const retentionInput = z.strictObject({ messageRetentionDays: days, fileRetentionDays: days });

export const WEBHOOK_EVENTS = ["message.created", "task.created", "task.updated", "member.joined", "announcement.published"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const apiKeyInput = z.strictObject({ name: z.string().trim().min(1).max(60) });
export const webhookInput = z.strictObject({
  url: z.url({ protocol: /^https?$/ }).max(500),
  enabled: z.boolean().default(true),
});

export interface TwoFactorSetup { secret: string; otpauthUrl: string }
export interface SecurityResponse {
  policy: { requireTwoFactor: boolean; requireSso: boolean };
  sso: { issuer: string; clientId: string; autoJoin: boolean; hasSecret: boolean; callbackUrl: string } | null;
  domains: { id: string; domain: string; verified: boolean; recordName: string; recordValue: string }[];
  retention: { messageRetentionDays: number | null; fileRetentionDays: number | null };
}
export interface ApiKeyResponse { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }
export interface WebhookResponse {
  id: string; url: string; enabled: boolean;
  deliveries: { id: string; eventType: string; status: "PENDING" | "SENT" | "FAILED"; attempts: number; responseStatus: number | null; createdAt: string }[];
}
