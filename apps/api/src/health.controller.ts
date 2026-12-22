import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import type { Redis } from "ioredis";
import { Public } from "./common/guards.js";
import { DATABASE, REDIS } from "./tokens.js";

type Check = "up" | "down" | "not_configured";

const probe = async (work: () => Promise<unknown>): Promise<Check> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      work(),
      new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), 3000))),
    ]);
    return "up";
  } catch {
    return "down";
  } finally {
    clearTimeout(timer);
  }
};

@ApiTags("health")
@Public()
@Controller("health")
export class HealthController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis | null,
  ) {}

  @Get()
  live() {
    return { status: "ok" };
  }

  @Get("ready")
  async ready() {
    const redis = this.redis;
    const checks = {
      database: await probe(() => this.db.platform.$queryRaw`SELECT 1`),
      redis: redis ? await probe(() => redis.ping()) : ("not_configured" as Check),
    };
    if (Object.values(checks).includes("down")) {
      throw new ServiceUnavailableException({ code: "NOT_READY", message: "A dependency is unavailable", details: checks });
    }
    return { status: "ok", checks };
  }
}
