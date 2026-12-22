// Plans, subscriptions and the platform console. Limits are data; null means unlimited.
import { z } from "zod";

const limit = z.number().int().min(0).max(1_000_000).nullable();
export const planLimits = z.strictObject({ members: limit, storageGb: limit, projects: limit });
export const planFeatures = z.strictObject({ meetings: z.boolean() });
const cents = z.number().int().min(0).max(100_000_000).nullable();
const priceId = z.string().trim().regex(/^price_[A-Za-z0-9_]+$/, "Stripe price IDs start with price_").nullable();
export const updatePlanInput = z.strictObject({
  name: z.string().trim().min(1).max(40),
  priceMonthlyCents: cents,
  priceYearlyCents: cents,
  currency: z.string().regex(/^[a-z]{3}$/),
  stripePriceMonthlyId: priceId,
  stripePriceYearlyId: priceId,
  trialDays: z.number().int().min(0).max(90),
  isPublic: z.boolean(),
  limits: planLimits,
  features: planFeatures,
});
export const BILLING_INTERVALS = ["month", "year"] as const;
export const checkoutInput = z.strictObject({ planKey: z.string().max(40), interval: z.enum(BILLING_INTERVALS) });
export const supportTicketInput = z.strictObject({ subject: z.string().trim().min(3).max(120), body: z.string().trim().min(10).max(4000) });
export const TICKET_STATUSES = ["OPEN", "PENDING", "RESOLVED", "CLOSED"] as const;
export const ticketStatusInput = z.strictObject({ status: z.enum(TICKET_STATUSES) });
export const organizationStatusInput = z.strictObject({ status: z.enum(["ACTIVE", "SUSPENDED"]) });
export const assignPlanInput = z.strictObject({ planKey: z.string().max(40) });
export const userStatusInput = z.strictObject({ status: z.enum(["ACTIVE", "SUSPENDED"]) });
export const platformSettingsInput = z.strictObject({ registrationOpen: z.boolean() });

export type PlanLimits = z.infer<typeof planLimits>;
export type PlanFeatures = z.infer<typeof planFeatures>;
export interface PublicPlan {
  key: string; name: string; priceMonthlyCents: number | null; priceYearlyCents: number | null; currency: string;
  trialDays: number; limits: PlanLimits; features: PlanFeatures;
}
export interface AdminPlan extends PublicPlan { stripePriceMonthlyId: string | null; stripePriceYearlyId: string | null; isPublic: boolean }
export interface InvoiceResponse {
  id: string; number: string | null; status: string; amountDueCents: number; amountPaidCents: number; currency: string;
  hostedUrl: string | null; issuedAt: string | null;
}
export interface BillingResponse {
  plan: PublicPlan;
  subscription: {
    planName: string; status: string; interval: string | null; currentPeriodEnd: string | null; trialEndsAt: string | null;
    cancelAtPeriodEnd: boolean; managedByProvider: boolean;
  } | null;
  usage: { members: number; storageBytes: number; projects: number };
  /** False until a payment provider is configured; nothing can be bought then. */
  paymentsAvailable: boolean;
  plans: (PublicPlan & { purchasable: { month: boolean; year: boolean } })[];
  invoices: InvoiceResponse[];
}
export interface TicketResponse {
  id: string; subject: string; body: string; status: (typeof TICKET_STATUSES)[number]; createdAt: string;
  organization?: string | null; requester?: string;
}

export interface PlatformOverview {
  organizations: { total: number; active: number; suspended: number; new30Days: number };
  users: { total: number; active30Days: number; new30Days: number };
  /** Monthly recurring revenue from provider subscriptions, per currency. */
  mrr: { currency: string; cents: number }[];
  plans: { key: string; name: string; organizations: number }[];
  storageBytes: number;
  canceled30Days: number;
  openTickets: number;
}
export interface PlatformOrganization {
  id: string; name: string; slug: string; status: string; members: number; storageBytes: number; planKey: string;
  subscriptionStatus: string | null; createdAt: string;
}
export interface PlatformUser {
  id: string; email: string; fullName: string; status: string; verified: boolean; organizations: number; isPlatformAdmin: boolean; createdAt: string;
}
export interface PlatformSystem {
  database: boolean; redis: "up" | "down" | "not_configured"; email: boolean; meetings: boolean; payments: boolean;
  registrationOpen: boolean;
  audit: { id: string; action: string; actor: string | null; target: string | null; createdAt: string }[];
}
