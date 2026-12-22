import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Database } from "@persend/database";
import type { PushMessage, PushProvider } from "../providers/push.js";
import { DATABASE, PUSH } from "../tokens.js";

@Injectable()
export class PushService {
  private readonly logger = new Logger("Push");

  constructor(@Inject(DATABASE) private readonly db: Database, @Inject(PUSH) private readonly provider: PushProvider | null) {}

  get available() {
    return this.provider !== null;
  }

  /** Only to devices still signed in: signing out or revoking a session stops its notifications. */
  async toUser(userId: string, message: PushMessage) {
    if (!this.provider) return;
    const sessions = await this.db.platform.userSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() }, deviceId: { not: null } }, select: { deviceId: true },
    });
    const devices = await this.db.platform.userDevice.findMany({
      where: { userId, pushToken: { not: null }, id: { in: sessions.map((s) => s.deviceId!) } },
    });
    for (const device of devices) {
      try {
        if ((await this.provider.send(device.pushToken!, message)) === "gone") {
          await this.db.platform.userDevice.update({ where: { id: device.id }, data: { pushToken: null } });
        }
      } catch (error) {
        this.logger.warn((error as Error).message);
      }
    }
  }
}
