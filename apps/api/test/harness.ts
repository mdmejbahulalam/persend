import "reflect-metadata";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { INestApplication } from "@nestjs/common";
import { createDatabase } from "@persend/database";
import { parseServerEnv } from "@persend/shared";
import { startTestPostgres } from "../../../packages/database/test/postgres.js";
import { createApp, type Overrides } from "../src/app.js";
import type { Mail } from "../src/providers/mail.js";
import { Client } from "./client.js";

export const PASSWORD = "correct horse battery";

export async function startHarness(overrides: Overrides = {}) {
  const server = await startTestPostgres();
  const uploads = await mkdtemp(join(tmpdir(), "persend-up-"));
  const mails: Mail[] = [];
  const apps: INestApplication[] = [];
  const db = createDatabase(server.url, { poolSize: 2 });

  async function start(extra: Record<string, string> = {}) {
    const env = parseServerEnv({
      NODE_ENV: "test", DATABASE_URL: server.url, JWT_SECRET: "t".repeat(40), UPLOAD_DIR: uploads,
      RATE_LIMIT_DISABLED: "true", ...extra,
    });
    const app = await createApp(env, { mailer: { send: (mail) => void mails.push(mail) }, ...overrides });
    await app.listen(0);
    apps.push(app);
    return (await app.getUrl()).replace("[::1]", "localhost") + "/api/v1";
  }
  const base = await start();

  const tokenFor = (to: string, path: string) => {
    const mail = mails.filter((m) => m.to === to && m.text.includes(path)).at(-1);
    const token = mail?.text.match(new RegExp(`${path.replace("?", "\\?")}([\\w-]+)`))?.[1];
    if (!token) throw new Error(`no ${path} mail for ${to}`);
    return token;
  };

  /** A verified, signed-in person. */
  async function person(name: string, url = base) {
    const email = `${name}@example.test`;
    const client = new Client(url);
    await client.post("/auth/register", { fullName: name, email, password: PASSWORD });
    await client.post("/auth/verify-email", { token: tokenFor(email, "/verify-email?token="), password: PASSWORD });
    const res = await client.post("/auth/login", { email, password: PASSWORD });
    if (res.status !== 204) throw new Error(`login failed for ${name}: ${res.status}`);
    return { client, email };
  }

  async function organization(name: string) {
    const owner = await person(`${name}-owner`);
    const created = await owner.client.post("/organizations", { name: `${name} Ltd`, slug: `${name}-ltd` });
    const id: string = created.body.id;
    const path = `/organizations/${id}`;
    const roles = (await owner.client.get(`${path}/roles`)).body as { id: string; key: string }[];
    const role = (key: string) => roles.find((r) => r.key === key)!.id;
    /** Invites a person, has them accept, and returns their client and member id. */
    async function join(who: string, roleKey: string) {
      const joined = await person(who);
      const invite = await owner.client.post(`${path}/invitations`, { emails: [joined.email], roleId: role(roleKey) });
      const token = invite.body.invited[0].link.split("/invite/")[1];
      await joined.client.post("/invitations/accept", { token });
      const memberId: string = (await joined.client.get(path)).body.membership.memberId;
      return { ...joined, memberId };
    }
    const memberId: string = (await owner.client.get(path)).body.membership.memberId;
    return { id, path, role, join, owner: { ...owner, memberId } };
  }

  return {
    base, db, mails, start, tokenFor, person, organization,
    /** The first server, for tests that drive its background work directly. */
    app: apps[0]!,
    async stop() {
      for (const app of apps) await app.close();
      await db.disconnect();
      await server.stop();
      await rm(uploads, { recursive: true, force: true });
    },
  };
}
