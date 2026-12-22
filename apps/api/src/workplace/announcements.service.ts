// Audience rules and publishing, including scheduled announcements.
import { Inject, Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import type { Database, Prisma, TenantTransaction } from "@persend/database";
import type { Membership } from "../common/http.js";
import { DATABASE } from "../tokens.js";
import { NotificationsService } from "./notifications.service.js";
import { WebhooksService } from "../integrations/webhooks.service.js";

@Injectable()
export class AnnouncementsService implements OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private readonly logger = new Logger("Announcements");

  constructor(
    @Inject(WebhooksService) private readonly webhooks: WebhooksService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  /** Runs inside the API so scheduling works without Redis; the status claim makes several instances safe. */
  start() {
    this.timer = setInterval(() => void this.publishDue().catch((e: Error) => this.logger.error(e.message)), 30_000).unref();
  }
  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  async publishDue() {
    const due = await this.db.platform.announcement.findMany({
      where: { status: "SCHEDULED", publishAt: { lte: new Date() }, deletedAt: null }, select: { id: true, organizationId: true }, take: 100,
    });
    for (const { id, organizationId } of due) await this.publish(organizationId, id);
  }

  async publish(organizationId: string, id: string) {
    const published = await this.db.withTenant(organizationId, async (tx) => {
      const { count } = await tx.announcement.updateMany({
        where: { id, status: { in: ["DRAFT", "SCHEDULED"] }, deletedAt: null }, data: { status: "PUBLISHED", publishedAt: new Date() },
      });
      if (!count) return null;
      const row = await tx.announcement.findUniqueOrThrow({ where: { id }, include: { announcementTargets: true } });
      return { authorId: row.authorId, recipients: await this.audience(tx, row.announcementTargets) };
    });
    if (published) {
      await this.notifications.notify(organizationId, published.recipients, { type: "ANNOUNCEMENT", actorId: published.authorId, entityType: "announcement", entityId: id });
      await this.webhooks.emit(organizationId, "announcement.published", id);
    }
  }

  private async audience(tx: TenantTransaction, targets: { type: string; departmentId: string | null; teamId: string | null }[]) {
    const where: Prisma.OrganizationMemberWhereInput[] = targets.map((t) =>
      t.type === "DEPARTMENT" ? { departmentMembers: { some: { departmentId: t.departmentId! } } }
      : t.type === "TEAM" ? { teamMembers: { some: { teamId: t.teamId! } } }
      // Guests are not part of the organization-wide audience.
      : { memberRoles: { none: { role: { key: "guest" } } } });
    return (await tx.organizationMember.findMany({ where: { status: "ACTIVE", OR: where }, select: { id: true } })).map((m) => m.id);
  }

  /** What this person may read: published, unexpired and addressed to them; publishers see everything. */
  async visibleTo(tx: TenantTransaction, member: Membership): Promise<Prisma.AnnouncementWhereInput> {
    if (member.permissions.has("announcement.publish")) return { deletedAt: null };
    const departments = (await tx.departmentMember.findMany({ where: { memberId: member.memberId } })).map((d) => d.departmentId);
    const teams = (await tx.teamMember.findMany({ where: { memberId: member.memberId } })).map((t) => t.teamId);
    return {
      deletedAt: null, status: "PUBLISHED",
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        { announcementTargets: { some: { OR: [
          ...(member.roles.includes("guest") ? [] : [{ type: "ORGANIZATION" as const }]),
          { departmentId: { in: departments } }, { teamId: { in: teams } },
        ] } } },
      ],
    };
  }
}
