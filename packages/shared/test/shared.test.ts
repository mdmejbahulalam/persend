import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, SYSTEM_ROLES, canGrant, clientEvents, parseServerEnv } from "../src/index.js";

const role = (key: string) => SYSTEM_ROLES.find((r) => r.key === key)!;

describe("system roles", () => {
  it("defines the seven default roles", () => expect(SYSTEM_ROLES).toHaveLength(7));
  it("gives the owner everything", () => expect(role("owner").permissions).toEqual(ALL_PERMISSIONS));
  it("keeps deletion and billing from admins", () => {
    expect(role("admin").permissions).not.toContain("organization.delete");
    expect(role("admin").permissions).not.toContain("billing.manage");
  });
  it("blocks privilege escalation", () => {
    const admin = new Set(role("admin").permissions);
    expect(canGrant(admin, role("employee").permissions)).toBe(true);
    expect(canGrant(admin, ["billing.manage"])).toBe(false);
  });
});

describe("environment", () => {
  it("treats an empty optional variable as unset", () => {
    const env = parseServerEnv({ JWT_SECRET: "x".repeat(32), DATABASE_URL: "postgresql://u:p@localhost:5432/db", REDIS_URL: "" });
    expect(env.REDIS_URL).toBeUndefined();
  });
  it("names the bad variable without echoing secrets", () => {
    expect(() => parseServerEnv({ DATABASE_URL: "hunter2" })).toThrow(/DATABASE_URL/);
    expect(() => parseServerEnv({ DATABASE_URL: "hunter2" })).not.toThrow(/hunter2/);
  });
});

describe("realtime contracts", () => {
  it("rejects unknown fields", () => {
    const id = "01890f3e-7b8a-7cc0-8000-000000000000";
    expect(clientEvents["typing:start"].safeParse({ conversationId: id, room: "x" }).success).toBe(false);
  });
});
