import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "./generated/client.js";

export * from "./generated/client.js";

export type TenantTransaction = Prisma.TransactionClient;

export interface Database {
  /**
   * Unscoped access that bypasses row-level security. Only for identity, sign-in lookups,
   * platform administration, billing webhooks and the outbox dispatcher.
   */
  platform: PrismaClient;
  /** Runs `work` in a transaction that can only see and change one organization's rows. */
  withTenant<T>(organizationId: string, work: (tx: TenantTransaction) => Promise<T>): Promise<T>;
  disconnect(): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createDatabase(connectionString: string, options: { poolSize?: number } = {}): Database {
  const platform = new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      max: options.poolSize ?? 10,
      connectionTimeoutMillis: 3000,
    }),
  });

  return {
    platform,
    async withTenant(organizationId, work) {
      if (!UUID.test(organizationId)) throw new TypeError("organizationId must be a UUID");
      return platform.$transaction(async (tx) => {
        // Both settings are local to this transaction, so pooled connections never leak them.
        await tx.$executeRawUnsafe("SET LOCAL ROLE persend_app");
        await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
        return work(tx);
      });
    },
    disconnect: () => platform.$disconnect(),
  };
}
