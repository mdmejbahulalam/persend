// Removes content older than an organization chose to keep it. Runs inside the API, so it needs no Redis.
import { Inject, Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import type { Database } from "@persend/database";
import type { Storage } from "../providers/storage.js";
import { DATABASE, STORAGE } from "../tokens.js";

const BATCH = 500;
const before = (days: number) => new Date(Date.now() - days * 86_400_000);

@Injectable()
export class RetentionService implements OnApplicationShutdown {
  private readonly logger = new Logger("Retention");
  private timer?: NodeJS.Timeout;

  constructor(@Inject(DATABASE) private readonly db: Database, @Inject(STORAGE) private readonly storage: Storage) {}

  start() {
    this.timer = setInterval(() => void this.run().catch((e: Error) => this.logger.error(e.message)), 3_600_000).unref();
  }
  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  async run() {
    const policies = await this.db.platform.organizationSetting.findMany({
      where: { OR: [{ messageRetentionDays: { not: null } }, { fileRetentionDays: { not: null } }] },
    });
    for (const p of policies) {
      const messages = p.messageRetentionDays ? await this.messages(p.organizationId, before(p.messageRetentionDays)) : 0;
      const files = p.fileRetentionDays ? await this.files(p.organizationId, before(p.fileRetentionDays)) : 0;
      if (messages || files) {
        await this.db.platform.auditLog.create({ data: { organizationId: p.organizationId, action: "retention.applied", metadata: { messages, files } } });
      }
    }
  }

  /** The row stays so numbering and threads hold together; what was said does not. */
  private async messages(organizationId: string, cutoff: Date) {
    let total = 0;
    for (;;) {
      const count = await this.db.withTenant(organizationId, async (tx) => {
        const ids = (await tx.message.findMany({
          // Includes messages people had already deleted, whose attachments and reactions may remain.
          where: { createdAt: { lt: cutoff }, OR: [{ deletedAt: null }, { hasAttachment: true }] }, select: { id: true }, take: BATCH,
        })).map((m) => m.id);
        const where = { messageId: { in: ids } };
        await tx.messageReaction.deleteMany({ where });
        await tx.messageAttachment.deleteMany({ where });
        await tx.messageMention.deleteMany({ where });
        await tx.messagePin.deleteMany({ where });
        await tx.messageReport.deleteMany({ where });
        await tx.message.updateMany({ where: { id: { in: ids } }, data: { content: {}, plainText: "", hasLink: false, hasAttachment: false, deletedAt: new Date() } });
        return ids.length;
      });
      total += count;
      if (count < BATCH) return total;
    }
  }

  private async files(organizationId: string, cutoff: Date) {
    let total = 0;
    for (;;) {
      const rows = await this.db.withTenant(organizationId, (tx) =>
        tx.file.findMany({ where: { createdAt: { lt: cutoff }, deletedAt: null }, select: { id: true, storageKey: true }, take: BATCH }));
      for (const file of rows) {
        await this.storage.delete(file.storageKey);
        await this.db.withTenant(organizationId, (tx) => tx.file.update({ where: { id: file.id }, data: { deletedAt: new Date(), status: "DELETED" } }));
      }
      total += rows.length;
      if (rows.length < BATCH) return total;
    }
  }
}
