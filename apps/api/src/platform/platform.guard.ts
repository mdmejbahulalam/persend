import { type CanActivate, type ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Database } from "@persend/database";
import { type AppRequest, fail } from "../common/http.js";
import type { ServerEnv } from "@persend/shared";
import { DATABASE, ENV } from "../tokens.js";

/** For the people who run the service. Everyone else is told there is nothing here. */
@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(@Inject(DATABASE) private readonly db: Database, @Inject(ENV) private readonly env: ServerEnv) {}

  async canActivate(context: ExecutionContext) {
    const { auth } = context.switchToHttp().getRequest<AppRequest>();
    const user = auth && (await this.db.platform.user.findUnique({ where: { id: auth.userId } }));
    if (!user?.isPlatformAdmin || !user.emailVerifiedAt) fail(404, "NOT_FOUND", "Not found");
    if (this.env.NODE_ENV === "production" && !user.twoFactorEnabledAt) fail(403, "TWO_FACTOR_NEEDED", "Turn on two-factor sign-in to use the console");
    return true;
  }
}
