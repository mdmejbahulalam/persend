import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { Database } from "@persend/database";
import type { ServerEnv } from "@persend/shared";
import { open } from "../common/secrets.js";
import { matchTotp } from "../common/totp.js";
import { DATABASE, ENV } from "../tokens.js";

export const recoveryDigest = (code: string) => createHash("sha256").update(code.toLowerCase()).digest("hex");
export const newRecoveryCodes = () => Array.from({ length: 8 }, () => randomBytes(5).toString("hex").replace(/(.{5})/, "$1-"));

@Injectable()
export class TwoFactorService {
  constructor(@Inject(DATABASE) private readonly db: Database, @Inject(ENV) private readonly env: ServerEnv) {}

  /** Each app code and each recovery code works once, including against two simultaneous attempts. */
  async consume(userId: string, code: string) {
    const user = await this.db.platform.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.twoFactorSecret) return false;
    if (code.includes("-")) {
      const used = recoveryDigest(code);
      const rest = user.twoFactorRecovery.filter((c) => c !== used);
      const { count } = await this.db.platform.user.updateMany({ where: { id: userId, twoFactorRecovery: { has: used } }, data: { twoFactorRecovery: rest } });
      return count === 1;
    }
    const step = matchTotp(open(this.env, user.twoFactorSecret), code, user.twoFactorLastStep);
    if (step === null) return false;
    const { count } = await this.db.platform.user.updateMany({
      where: { id: userId, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] }, data: { twoFactorLastStep: step },
    });
    return count === 1;
  }
}
