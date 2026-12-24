// Request schemas and response shapes shared by the API and every client.
import { z } from "zod";
import { emojiValue } from "./messaging.js";
import { ALL_PERMISSIONS, type Permission } from "./permissions.js";

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const optional = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v === undefined ? undefined : v || null));
export const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const password = z.string().min(10, "Use at least 10 characters").max(128);
const token = z.string().min(20).max(200);
export const timeZone = z.string().max(64).refine((tz) => {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}, "Unknown time zone");
export const slug = z.string().trim().toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/, "3–48 lowercase letters, numbers or hyphens");
export const ORGANIZATION_SIZES = ["1-10", "11-50", "51-200", "201-1000", "1000+"] as const;
export const MANUAL_STATUSES = ["AVAILABLE", "BUSY", "DND", "AWAY"] as const;

export const registerInput = z.strictObject({ fullName: text(80), email, password });
export const loginInput = z.strictObject({ email, password: z.string().min(1).max(128), code: z.string().trim().max(20).optional() });
export const tokenInput = z.strictObject({ token });
export const verifyEmailInput = z.strictObject({ token, password: z.string().min(1).max(128) });
export const emailInput = z.strictObject({ email });
export const resetPasswordInput = z.strictObject({ token, password });
export const changePasswordInput = z.strictObject({ currentPassword: z.string().min(1).max(128), newPassword: password });

export const profileInput = z.strictObject({
  fullName: text(80).optional(),
  phone: optional(32),
  timeZone: timeZone.optional(),
  locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional(),
  about: optional(500),
});
export const statusInput = z.strictObject({
  status: z.enum(MANUAL_STATUSES).nullable(), customText: optional(100), emoji: emojiValue.nullable().optional(),
  /** Clears the status after this long. */
  clearAfterMinutes: z.number().int().min(1).max(60 * 24 * 30).nullable().optional(),
});

export const createOrganizationInput = z.strictObject({
  name: text(80, 2), slug, description: optional(500),
  sizeRange: z.enum(ORGANIZATION_SIZES).optional(), timeZone: timeZone.optional(),
});
export const updateOrganizationInput = z.strictObject({
  name: text(80, 2).optional(), slug: slug.optional(), description: optional(500),
  sizeRange: z.enum(ORGANIZATION_SIZES).optional(), timeZone: timeZone.optional(),
  defaultLocale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional(),
});

export const inviteInput = z.strictObject({ emails: z.array(email).min(1).max(20), roleId: z.uuid() });
export const updateMemberInput = z.strictObject({
  jobTitle: optional(80), employeeId: optional(40), workLocation: optional(80),
  departmentId: z.uuid().nullable().optional(),
});
export const memberStatusInput = z.strictObject({ status: z.enum(["ACTIVE", "SUSPENDED", "REMOVED"]) });
export const memberRolesInput = z.strictObject({ roleIds: z.array(z.uuid()).min(1).max(10) });

const permission = z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]);
export const roleInput = z.strictObject({ name: text(50, 2), description: optional(200), permissions: z.array(permission).max(ALL_PERMISSIONS.length) });
export const departmentInput = z.strictObject({ name: text(80, 2), description: optional(300) });
export const contactInput = z.strictObject({ name: text(80), email, message: text(4000, 10) });

export interface MeResponse {
  user: {
    id: string; email: string; emailVerified: boolean; isPlatformAdmin: boolean; twoFactorEnabled: boolean; fullName: string; phone: string | null;
    timeZone: string; locale: string; about: string | null; hasAvatar: boolean; updatedAt: string;
    status: (typeof MANUAL_STATUSES)[number] | null; customText: string | null; statusEmoji: string | null;
  };
  organizations: { id: string; name: string; slug: string; hasLogo: boolean }[];
}
export interface OrganizationResponse {
  id: string; name: string; slug: string; description: string | null; sizeRange: string | null;
  timeZone: string; defaultLocale: string; hasLogo: boolean; updatedAt: string;
  membership: { memberId: string; permissions: Permission[]; roles: string[] };
}
export interface MemberResponse {
  id: string; userId: string; fullName: string; email: string; status: "ACTIVE" | "SUSPENDED" | "REMOVED";
  jobTitle: string | null; employeeId: string | null; workLocation: string | null; hasAvatar: boolean;
  phone: string | null; timeZone: string; about: string | null;
  presence: (typeof MANUAL_STATUSES)[number] | null; customText: string | null; statusEmoji: string | null;
  /** When a guest's access ends. */
  expiresAt: string | null;
  department: { id: string; name: string } | null;
  roles: { id: string; key: string; name: string }[];
  joinedAt: string;
}
export interface RoleResponse { id: string; key: string; name: string; description: string | null; isSystem: boolean; permissions: Permission[]; memberCount: number }
export interface DepartmentResponse { id: string; name: string; description: string | null; memberCount: number }
export interface InvitationResponse { id: string; email: string; role: string; expiresAt: string; createdAt: string }
export interface SessionResponse { id: string; userAgent: string | null; ipAddress: string | null; lastUsedAt: string; createdAt: string; current: boolean }
export interface LoginEventResponse { id: string; success: boolean; ipAddress: string | null; userAgent: string | null; createdAt: string }
