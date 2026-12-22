// Outgoing webhooks. Only things anyone in the organization could see are ever sent.
import { createHmac, randomUUID } from "node:crypto";
import { Inject, Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import type { Database, Prisma, TenantTransaction } from "@persend/database";
import type { ServerEnv, WebhookEvent } from "@persend/shared";
import { safeFetch } from "../common/safe-fetch.js";
import { open } from "../common/secrets.js";
import { OPEN_CHANNEL } from "./visibility.js";
import { DATABASE, ENV } from "../tokens.js";

const RETRY_MINUTES = [1, 5, 30, 120];

export const sign = (secret: string, timestamp: number, body: string) =>
  `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;

@Injectable()
export class WebhooksService implements OnApplicationShutdown {
  private readonly logger = new Logger("Webhooks");
  private timer?: NodeJS.Timeout;

  constructor(@Inject(DATABASE) private readonly db: Database, @Inject(ENV) private readonly env: ServerEnv) {}

  start() {
    this.timer = setInterval(() => void this.deliverDue().catch((e: Error) => this.logger.error(e.message)), 15_000).unref();
  }
  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  private async payload(tx: TenantTransaction, event: WebhookEvent, id: string): Promise<object | null> {
    if (event === "message.created") {
      return tx.message.findFirst({
        where: { id, deletedAt: null, conversation: { channel: OPEN_CHANNEL } },
        select: { id: true, conversationId: true, senderId: true, threadRootId: true, plainText: true, createdAt: true },
      });
    }
    if (event === "task.created" || event === "task.updated") {
      return tx.task.findFirst({ where: { id }, select: { id: true, projectId: true, title: true, status: true, priority: true, dueDate: true } });
    }
    if (event === "member.joined") return tx.organizationMember.findFirst({ where: { id }, select: { id: true, joinedAt: true } });
    return tx.announcement.findFirst({
      where: { id, announcementTargets: { some: { type: "ORGANIZATION" } } }, select: { id: true, title: true, publishedAt: true },
    });
  }

  /** Never fails the action that caused it. */
  async emit(organizationId: string, event: WebhookEvent, id: string) {
    try {
      const queued = await this.db.withTenant(organizationId, async (tx) => {
        const endpoints = await tx.webhookEndpoint.findMany({ where: { enabled: true }, select: { id: true } });
        const data = endpoints.length ? await this.payload(tx, event, id) : null;
        if (!data) return 0;
        const eventId = randomUUID();
        const payload = { id: eventId, type: event, organizationId, createdAt: new Date().toISOString(), data } as unknown as Prisma.InputJsonValue;
        await tx.webhookDelivery.createMany({
          data: endpoints.map((e) => ({ organizationId, endpointId: e.id, eventId, eventType: event, payload, nextAttemptAt: new Date() })),
        });
        return endpoints.length;
      });
      if (queued) void this.deliverDue().catch((e: Error) => this.logger.error(e.message));
    } catch (error) {
      this.logger.error(`could not queue ${event}: ${(error as Error).message}`);
    }
  }

  async deliverDue() {
    const due = await this.db.platform.webhookDelivery.findMany({ where: { status: "PENDING", nextAttemptAt: { lte: new Date() } }, take: 50, orderBy: { nextAttemptAt: "asc" } });
    for (const delivery of due) {
      // Claim it, so two instances never send the same attempt.
      const claim = await this.db.platform.webhookDelivery.updateMany({
        where: { id: delivery.id, attempts: delivery.attempts, status: "PENDING" }, data: { attempts: delivery.attempts + 1, nextAttemptAt: new Date(Date.now() + 60_000) },
      });
      if (!claim.count) continue;
      const endpoint = await this.db.platform.webhookEndpoint.findUnique({ where: { id: delivery.endpointId } });
      let status: number | null = null;
      try {
        if (!endpoint?.enabled) throw new Error("endpoint is off");
        const body = JSON.stringify(delivery.payload);
        status = (await safeFetch(this.env)(endpoint.url, {
          method: "POST", body,
          headers: { "content-type": "application/json", "user-agent": "PerSend-Webhooks", "persend-signature": sign(open(this.env, endpoint.encryptedSecret), Math.floor(Date.now() / 1000), body) },
        })).status;
      } catch (error) {
        this.logger.warn(`delivery ${delivery.id} failed: ${(error as Error).message}`);
      }
      const ok = status !== null && status >= 200 && status < 300;
      const wait = RETRY_MINUTES[delivery.attempts];
      await this.db.platform.webhookDelivery.update({
        where: { id: delivery.id },
        data: { responseStatus: status, status: ok ? "SENT" : wait && endpoint?.enabled ? "PENDING" : "FAILED",
          nextAttemptAt: ok || !wait ? null : new Date(Date.now() + wait * 60_000) },
      });
    }
  }
}
