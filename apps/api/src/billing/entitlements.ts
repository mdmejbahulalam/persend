// What an organization's plan allows. Every limit check goes through here; none is hardcoded elsewhere.
import { Injectable } from "@nestjs/common";
import type { Prisma, TenantTransaction } from "@persend/database";
import type { PlanFeatures, PlanLimits, PublicPlan } from "@persend/shared";
import { fail } from "../common/http.js";

/** A canceled or never-completed subscription falls back to Free. */
export const LIVE = ["TRIALING", "ACTIVE", "PAST_DUE"] as const;
type PlanRow = Prisma.SubscriptionPlanGetPayload<object>;

export const publicPlan = (p: PlanRow): PublicPlan => ({
  key: p.key, name: p.name, priceMonthlyCents: p.priceMonthlyCents, priceYearlyCents: p.priceYearlyCents, currency: p.currency,
  trialDays: p.trialDays, limits: p.limits as unknown as PlanLimits, features: p.features as unknown as PlanFeatures,
});

const over: (message: string) => never = (message) => fail(402, "PLAN_LIMIT", message);

@Injectable()
export class Entitlements {
  async plan(tx: TenantTransaction): Promise<PlanRow> {
    const subscription = await tx.subscription.findFirst({ include: { plan: true } });
    if (subscription && (LIVE as readonly string[]).includes(subscription.status)) return subscription.plan;
    return tx.subscriptionPlan.findUniqueOrThrow({ where: { key: "free" } });
  }

  async usage(tx: TenantTransaction) {
    const [members, files, projects] = await Promise.all([
      tx.organizationMember.count({ where: { status: "ACTIVE" } }),
      tx.file.aggregate({ where: { deletedAt: null }, _sum: { sizeBytes: true } }),
      tx.project.count({ where: { deletedAt: null } }),
    ]);
    return { members, storageBytes: Number(files._sum.sizeBytes ?? 0), projects };
  }

  private async limits(tx: TenantTransaction) {
    return (await this.plan(tx)).limits as unknown as PlanLimits;
  }

  /** Call with the organization locked, so two requests cannot both take the last place. */
  async assertMembers(tx: TenantTransaction, adding: number, { countInvitations = false } = {}) {
    const { members } = await this.limits(tx);
    if (members === null) return;
    let used = await tx.organizationMember.count({ where: { status: "ACTIVE" } });
    if (countInvitations) used += await tx.organizationInvitation.count({ where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } });
    if (used + adding > members) over(`Your plan allows ${members} people. Upgrade to add more.`);
  }

  async assertStorage(tx: TenantTransaction, adding: number) {
    const { storageGb } = await this.limits(tx);
    if (storageGb === null) return;
    const { storageBytes } = await this.usage(tx);
    if (storageBytes + adding > storageGb * 1024 ** 3) over(`Your plan includes ${storageGb} GB of files. Upgrade for more room.`);
  }

  async assertProjects(tx: TenantTransaction) {
    const { projects } = await this.limits(tx);
    if (projects !== null && (await tx.project.count({ where: { deletedAt: null } })) >= projects) {
      over(`Your plan allows ${projects} projects. Upgrade to add more.`);
    }
  }

  async meetings(tx: TenantTransaction) {
    return ((await this.plan(tx)).features as unknown as PlanFeatures).meetings;
  }

  async assertMeetings(tx: TenantTransaction) {
    if (!(await this.meetings(tx))) over("Meetings are not part of your plan.");
  }
}
