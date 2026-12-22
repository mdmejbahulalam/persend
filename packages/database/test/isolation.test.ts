import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database, type TenantTransaction } from "../src/index.js";
import { startTestPostgres } from "./postgres.js";

let server: Awaited<ReturnType<typeof startTestPostgres>>;
let db: Database;

async function seedOrganization(slug: string) {
  const organization = await db.platform.organization.create({ data: { name: slug, slug } });
  const user = await db.platform.user.create({
    data: { email: `owner@${slug}.test`, passwordHash: "secret-hash", profile: { create: { fullName: slug } } },
  });
  const member = await db.platform.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  });
  const conversation = await db.platform.conversation.create({
    data: { organizationId: organization.id, type: "CHANNEL", createdById: member.id },
  });
  await db.platform.channel.create({
    data: { organizationId: organization.id, conversationId: conversation.id, type: "PUBLIC", name: "general" },
  });
  const message = await db.platform.message.create({
    data: {
      organizationId: organization.id, conversationId: conversation.id, seq: 1n, senderId: member.id,
      clientMessageId: randomUUID(), content: {}, plainText: `hello from ${slug}`,
    },
  });
  return { organization, user, member, conversation, message };
}

let a: Awaited<ReturnType<typeof seedOrganization>>;
let b: Awaited<ReturnType<typeof seedOrganization>>;

beforeAll(async () => {
  server = await startTestPostgres();
  db = createDatabase(server.url);
  a = await seedOrganization("alpha");
  b = await seedOrganization("bravo");
}, 180_000);

afterAll(async () => {
  await db?.disconnect();
  await server?.stop();
});

const asA = <T>(work: (tx: TenantTransaction) => Promise<T>) =>
  db.withTenant(a.organization.id, work);

const message = (overrides: Record<string, unknown>) => ({
  organizationId: a.organization.id, conversationId: a.conversation.id, seq: 2n, senderId: a.member.id,
  clientMessageId: randomUUID(), content: {}, plainText: "x", ...overrides,
});

describe("tenant isolation", () => {
  it("reads only the current organization", async () => {
    const rows = await asA((tx) => tx.message.findMany());
    expect(rows.map((r) => r.plainText)).toEqual(["hello from alpha"]);
    expect(await asA((tx) => tx.organization.findMany())).toHaveLength(1);
  });

  it("hides another organization's row even when asked for by id", async () => {
    expect(await asA((tx) => tx.message.findUnique({ where: { id: b.message.id } }))).toBeNull();
  });

  it("cannot update or delete another organization's rows", async () => {
    const updated = await asA((tx) => tx.message.updateMany({ where: { id: b.message.id }, data: { plainText: "owned" } }));
    const deleted = await asA((tx) => tx.message.deleteMany({ where: { id: b.message.id } }));
    expect([updated.count, deleted.count]).toEqual([0, 0]);
    const intact = await db.platform.message.findUniqueOrThrow({ where: { id: b.message.id } });
    expect(intact.plainText).toBe("hello from bravo");
  });

  it("cannot insert a row for another organization", async () => {
    await expect(
      asA((tx) => tx.department.create({ data: { organizationId: b.organization.id, name: "Intruders" } })),
    ).rejects.toThrow();
  });

  it("rejects references across organizations even without row-level security", async () => {
    await expect(db.platform.message.create({ data: message({ conversationId: b.conversation.id }) })).rejects.toThrow();
    await expect(db.platform.message.create({ data: message({ senderId: b.member.id }) })).rejects.toThrow();
  });

  it("shows only fellow members, never credential columns", async () => {
    const users = await asA((tx) => tx.user.findMany({ select: { email: true } }));
    expect(users).toEqual([{ email: "owner@alpha.test" }]);
    await expect(asA((tx) => tx.user.findMany({ select: { passwordHash: true } }))).rejects.toThrow();
    await expect(asA((tx) => tx.userSession.findMany())).rejects.toThrow();
  });

  it("does not leak tenant context to the next query on the pool", async () => {
    await asA((tx) => tx.message.count());
    expect(await db.platform.message.count()).toBe(2);
  });

  it("refuses a malformed organization id", async () => {
    await expect(db.withTenant("' OR 1=1 --", async () => 1)).rejects.toThrow(TypeError);
  });

  it("keeps audit logs append-only for the application role", async () => {
    await asA((tx) => tx.auditLog.create({ data: { organizationId: a.organization.id, action: "test" } }));
    await expect(asA((tx) => tx.auditLog.deleteMany())).rejects.toThrow();
  });
});

describe("schema invariants", () => {
  it("protects every table that has organization_id", async () => {
    const unprotected = await db.platform.$queryRaw<{ name: string }[]>`
      SELECT c.relname::text AS name FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id'
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND (NOT c.relrowsecurity OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid))`;
    expect(unprotected).toEqual([]);
  });

  it("keeps thread replies in the same conversation", async () => {
    const other = await db.platform.conversation.create({
      data: { organizationId: a.organization.id, type: "GROUP", createdById: a.member.id },
    });
    await expect(
      db.platform.message.create({ data: message({ conversationId: other.id, threadRootId: a.message.id }) }),
    ).rejects.toThrow();
  });

  it("deletes a whole organization without touching the other", async () => {
    await db.platform.organization.delete({ where: { id: b.organization.id } });
    expect(await db.platform.message.count({ where: { organizationId: b.organization.id } })).toBe(0);
    expect(await db.platform.message.count({ where: { organizationId: a.organization.id } })).toBe(1);
  });
});
