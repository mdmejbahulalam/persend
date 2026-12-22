import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "./client.js";
import { PASSWORD, startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
beforeAll(async () => { h = await startHarness(); }, 180_000);
afterAll(async () => { await h?.stop(); });

const login = (client: Client, email: string, password = PASSWORD) => client.post("/auth/login", { email, password });

describe("registration", () => {
  it("requires verification, and verification requires the password", async () => {
    const email = "new@example.test";
    const client = new Client(h.base);
    expect((await client.post("/auth/register", { fullName: "New", email, password: PASSWORD })).status).toBe(202);
    expect((await login(client, email)).body.error.code).toBe("EMAIL_NOT_VERIFIED");
    const token = h.tokenFor(email, "/verify-email?token=");
    expect((await client.post("/auth/verify-email", { token, password: "not it" })).body.error.code).toBe("WRONG_PASSWORD");
    expect((await client.post("/auth/verify-email", { token, password: PASSWORD })).status).toBe(204);
    expect((await client.post("/auth/verify-email", { token, password: PASSWORD })).body.error.code).toBe("LINK_EXPIRED");
    expect((await login(client, email)).status).toBe(204);
  });

  it("does not reveal or overwrite an existing account", async () => {
    const { email } = await h.person("taken");
    const attacker = new Client(h.base);
    const res = await attacker.post("/auth/register", { fullName: "Mallory", email, password: "attacker-password" });
    expect([res.status, res.body]).toEqual([202, { status: "check_email" }]);
    expect((await login(attacker, email, "attacker-password")).status).toBe(401);
    expect((await login(attacker, email)).status).toBe(204);
  });

  it("rejects weak passwords and unknown fields", async () => {
    const client = new Client(h.base);
    const res = await client.post("/auth/register", { fullName: "x", email: "w@example.test", password: "short", isPlatformAdmin: true });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
  });
});

describe("sessions", () => {
  it("sets hardened cookies and never returns secrets", async () => {
    const { email } = await h.person("cookies");
    const res = await login(new Client(h.base), email);
    const cookies = res.headers.getSetCookie();
    expect(cookies.find((c) => c.startsWith("ps_access"))).toMatch(/HttpOnly.*SameSite=Lax/);
    expect(cookies.find((c) => c.startsWith("ps_refresh"))).toMatch(/Path=\/api\/v1\/auth;.*HttpOnly/);
    expect(res.body).toBeNull();
  });

  it("blocks forged requests", async () => {
    const { client, email } = await h.person("csrf");
    expect((await client.request("PATCH", "/me/profile", { fullName: "x" }, { "x-csrf-token": "wrong" })).body.error.code).toBe("CSRF_FAILED");
    expect((await client.request("PATCH", "/me/profile", { fullName: "x" }, { Origin: "https://evil.example" })).body.error.code).toBe("BAD_ORIGIN");
    const login = await new Client(h.base, "https://evil.example").post("/auth/login", { email, password: PASSWORD });
    expect(login.status).toBe(403);
    expect((await client.patch("/me/profile", { fullName: "Real" })).status).toBe(204);
  });

  it("rotates refresh tokens and kills the session when a stolen one is replayed", async () => {
    const { client } = await h.person("rotate");
    const stolen = client.cookies.get("ps_refresh")!;
    expect((await client.post("/auth/refresh")).status).toBe(204);
    expect(client.cookies.get("ps_refresh")).not.toBe(stolen);

    const thief = new Client(h.base);
    thief.cookies.set("ps_refresh", stolen);
    expect((await thief.post("/auth/refresh")).status).toBe(409); // within the multi-tab grace period
    await h.db.platform.refreshToken.updateMany({ where: { usedAt: { not: null } }, data: { usedAt: new Date(Date.now() - 60_000) } });
    expect((await thief.post("/auth/refresh")).status).toBe(401);
    expect((await client.get("/me")).status).toBe(401);
  });

  it("revokes other sessions immediately", async () => {
    const { client, email } = await h.person("devices");
    const other = new Client(h.base);
    await login(other, email);
    const sessions = (await client.get("/me/sessions")).body as { id: string; current: boolean }[];
    expect(sessions).toHaveLength(2);
    await client.delete(`/me/sessions/${sessions.find((s) => !s.current)!.id}`);
    expect((await other.get("/me")).status).toBe(401);
    expect((await client.get("/me")).status).toBe(200);
  });

  it("cannot revoke someone else's session", async () => {
    const victim = await h.person("victim");
    const attacker = await h.person("attacker");
    const [session] = (await victim.client.get("/me/sessions")).body;
    expect((await attacker.client.delete(`/me/sessions/${session.id}`)).status).toBe(404);
    expect((await victim.client.get("/me")).status).toBe(200);
  });

  it("signs out on logout", async () => {
    const { client } = await h.person("leaver");
    const access = client.cookies.get("ps_access")!;
    expect((await client.post("/auth/logout")).status).toBe(204);
    client.cookies.set("ps_access", access);
    expect((await client.get("/me")).status).toBe(401);
  });

  it("resets the password once and ends every session", async () => {
    const { client, email } = await h.person("forgetful");
    await client.post("/auth/forgot-password", { email });
    const token = h.tokenFor(email, "/reset-password?token=");
    expect((await client.post("/auth/reset-password", { token, password: "a brand new password" })).status).toBe(204);
    expect((await client.get("/me")).status).toBe(401);
    expect((await client.post("/auth/reset-password", { token, password: "a brand new password" })).status).toBe(400);
    expect((await login(client, email)).status).toBe(401);
    expect((await login(client, email, "a brand new password")).status).toBe(204);
  });

  it("locks an account after repeated failures without saying so", async () => {
    const { email } = await h.person("bruteforced");
    const client = new Client(h.base);
    for (let i = 0; i < 10; i++) await login(client, email, "guess");
    const res = await login(client, email);
    expect([res.status, res.body.error.code]).toEqual([401, "INVALID_CREDENTIALS"]);
  });

  it("ignores a forged client address unless a proxy is configured", async () => {
    const { email } = await h.person("spoofer");
    const client = new Client(h.base);
    await client.request("POST", "/auth/login", { email, password: PASSWORD }, { "X-Forwarded-For": "6.6.6.6" });
    const sessions = (await client.get("/me/sessions")).body as { ipAddress: string; current: boolean }[];
    expect(sessions.find((s) => s.current)!.ipAddress).not.toBe("6.6.6.6");
  });

  it("limits attempts on one address even from changing IPs", async () => {
    const url = await h.start({ RATE_LIMIT_DISABLED: "false", TRUST_PROXY_HOPS: "1" });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await new Client(url).request("POST", "/auth/forgot-password", { email: "target@example.test" }, { "X-Forwarded-For": `10.0.0.${i}` });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
  }, 30_000);

  it("rate limits sign-in attempts", async () => {
    const url = await h.start({ RATE_LIMIT_DISABLED: "false" });
    const client = new Client(url);
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) statuses.push((await login(client, "nobody@example.test", "x")).status);
    expect(statuses.slice(0, 20)).toEqual(Array(20).fill(401));
    expect(statuses.slice(20)).toEqual([429, 429]);
  }, 30_000);
});
