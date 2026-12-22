import { createDatabase, type Database } from "@persend/database";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startTestPostgres } from "../../../packages/database/test/postgres.js";
import { purgeExpiredCredentials } from "../src/maintenance.js";

let server: Awaited<ReturnType<typeof startTestPostgres>>;
let db: Database;

beforeAll(async () => {
  server = await startTestPostgres();
  db = createDatabase(server.url);
}, 180_000);

afterAll(async () => {
  await db?.disconnect();
  await server?.stop();
});

it("removes only expired tokens", async () => {
  const user = await db.platform.user.create({ data: { email: "a@example.test" } });
  const token = (tokenHash: string, expiresAt: Date) =>
    db.platform.verificationToken.create({ data: { userId: user.id, purpose: "PASSWORD_RESET", tokenHash, expiresAt } });
  await token("old", new Date(Date.now() - 1000));
  await token("new", new Date(Date.now() + 60_000));

  expect(await purgeExpiredCredentials(db)).toEqual({ verificationTokens: 1, refreshTokens: 0 });
  expect(await db.platform.verificationToken.findMany({ select: { tokenHash: true } })).toEqual([{ tokenHash: "new" }]);
});
