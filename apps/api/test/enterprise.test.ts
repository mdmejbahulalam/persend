import { createHash, createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPrivateAddress } from "../src/common/safe-fetch.js";
import { totp } from "../src/common/totp.js";
import { RetentionService } from "../src/security/retention.service.js";
import { Client } from "./client.js";
import { PASSWORD, startHarness } from "./harness.js";

const dns = new Map<string, string>();
const hooks: { body: string; signature: string }[] = [];
let h: Awaited<ReturnType<typeof startHarness>>;
let base: string;
let acme: Awaited<ReturnType<typeof h.organization>>;
let other: Awaited<ReturnType<typeof h.organization>>;
let servers: Server[] = [];

/** A small identity provider that signs real tokens. */
let claims: Record<string, unknown> = {};
const codes = new Map<string, { nonce: string; challenge: string }>();
const keys = await generateKeyPair("RS256");
const listen = (handler: Parameters<typeof createServer>[1]) => new Promise<string>((resolve) => {
  const server = createServer(handler).listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`));
  servers.push(server);
});
const read = async (req: IncomingMessage) => Buffer.concat(await req.toArray()).toString();
let issuer: string;
let receiver: string;

beforeAll(async () => {
  issuer = await listen(async (req, res) => {
    const json = (value: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (req.url === "/.well-known/openid-configuration") {
      return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
        response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] });
    }
    if (req.url === "/jwks") return json({ keys: [{ ...(await exportJWK(keys.publicKey)), kid: "k", alg: "RS256", use: "sig" }] });
    const form = new URLSearchParams(await read(req));
    const grant = codes.get(form.get("code")!);
    if (!grant || createHash("sha256").update(form.get("code_verifier")!).digest("base64url") !== grant.challenge) return res.writeHead(400, { "content-type": "application/json" }).end('{"error":"invalid_grant"}');
    codes.delete(form.get("code")!);
    const id_token = await new SignJWT({ nonce: grant.nonce, ...claims }).setProtectedHeader({ alg: "RS256", kid: "k" })
      .setIssuer(issuer).setAudience("client-1").setSubject("subject").setIssuedAt().setExpirationTime("5m").sign(keys.privateKey);
    return json({ access_token: "at", token_type: "bearer", id_token });
  });
  receiver = await listen(async (req, res) => {
    hooks.push({ body: await read(req), signature: String(req.headers["persend-signature"]) });
    res.writeHead(204).end();
  });
  h = await startHarness({ meetings: null, payments: null, resolveTxt: async (name) => (dns.has(name) ? [[dns.get(name)!]] : []) });
  base = await h.start({ ALLOW_PRIVATE_URLS: "true" });
  acme = await h.organization("acme");
  other = await h.organization("other");
}, 120_000);
afterAll(async () => {
  for (const s of servers) s.close();
  await h.stop();
});

/** The same session, talking to the instance that may reach local test servers. */
const local = (client: Client) => {
  const copy = new Client(base);
  copy.cookies = client.cookies;
  return copy;
};
const secretFor = async (client: Client) => {
  const setup = await client.post("/me/two-factor/setup", { password: PASSWORD });
  expect(setup.status).toBe(200);
  return setup.body.secret as string;
};
const step = () => Math.floor(Date.now() / 30_000);

describe("two-factor sign-in", () => {
  it("is asked for after the password, and each code works once", async () => {
    const { client, email } = await h.person("tara");
    const secret = await secretFor(client);
    expect((await client.post("/me/two-factor/enable", { code: "000000" })).status).toBe(400);
    const enabled = await client.post("/me/two-factor/enable", { code: totp(secret, step()) });
    const recovery: string[] = enabled.body.recoveryCodes;
    expect(recovery).toHaveLength(8);
    expect((await client.get("/me")).body.user.twoFactorEnabled).toBe(true);

    const signIn = async (code?: string, password = PASSWORD) => (await new Client(h.base).post("/auth/login", { email, password, ...(code && { code }) }));
    expect((await signIn()).body.error.code).toBe("TWO_FACTOR_REQUIRED");
    // A wrong password reveals nothing about two-factor.
    expect((await signIn(undefined, "nonsense password")).body.error.code).toBe("INVALID_CREDENTIALS");
    expect((await signIn("123456")).status).toBe(401);
    const next = totp(secret, step() + 1);
    expect((await signIn(next)).status).toBe(204);
    expect((await signIn(next)).status).toBe(401);
    expect((await signIn(recovery[0]!)).status).toBe(204);
    expect((await signIn(recovery[0]!)).status).toBe(401);

    const stored = await h.db.platform.user.findUniqueOrThrow({ where: { email } });
    expect(stored.twoFactorSecret).not.toContain(secret);
    expect((await client.post("/me/two-factor/disable", { password: PASSWORD, code: recovery[1]! })).status).toBe(204);
    expect((await signIn()).status).toBe(204);
  });

  it("can be required by an organization, without affecting others", async () => {
    const org = await h.organization("strict");
    const bo = await org.join("bo", "employee");
    const require = () => org.owner.client.request("PUT", `${org.path}/security/policy`, { requireTwoFactor: true, requireSso: false });
    expect((await require()).body.error.code).toBe("SET_UP_FIRST");
    const secret = await secretFor(org.owner.client);
    await org.owner.client.post("/me/two-factor/enable", { code: totp(secret, step()) });
    expect((await require()).status).toBe(204);

    expect((await bo.client.get(org.path)).body.error.code).toBe("TWO_FACTOR_REQUIRED_BY_ORGANIZATION");
    expect((await bo.client.get("/me")).status).toBe(200);
    expect((await org.owner.client.get(org.path)).status).toBe(200);
    const mine = await secretFor(bo.client);
    await bo.client.post("/me/two-factor/enable", { code: totp(mine, step()) });
    expect((await bo.client.get(org.path)).status).toBe(200);
  });
});

describe("single sign-on", () => {
  const security = (path = "") => `${acme.path}/security${path}`;
  const put = (path: string, body: object) => local(acme.owner.client).request("PUT", security(path), body);
  const sso = () => ({ issuer, clientId: "client-1", clientSecret: "shh", autoJoin: true });

  /** Goes through the whole redirect dance as the person named in the claims. */
  async function signIn(email: string, person: Record<string, unknown>, tamper: Partial<Record<"state" | "nonce", string>> = {}) {
    const client = new Client(base);
    claims = person;
    const started = await client.get(`/auth/sso/start?email=${encodeURIComponent(email)}`);
    const to = new URL(started.headers.get("location")!);
    if (to.pathname !== "/authorize") return { client, at: to.pathname + to.search };
    const code = randomUUID();
    codes.set(code, { nonce: tamper.nonce ?? to.searchParams.get("nonce")!, challenge: to.searchParams.get("code_challenge")! });
    const done = await client.get(`/auth/sso/callback?code=${code}&state=${tamper.state ?? to.searchParams.get("state")}`);
    const at = new URL(done.headers.get("location")!);
    return { client, at: at.pathname + at.search };
  }

  it("needs a proven domain, and one organization per domain", async () => {
    expect((await put("/sso", sso())).status).toBe(204);
    const { id } = (await acme.owner.client.post(security("/domains"), { domain: "acme.test" })).body;
    expect((await signIn("new@acme.test", {})).at).toBe("/login?sso=unavailable");
    expect((await acme.owner.client.post(security(`/domains/${id}/verify`))).body.error.code).toBe("RECORD_NOT_FOUND");
    const record = (await acme.owner.client.get(security())).body.domains[0];
    dns.set(record.recordName, record.recordValue);
    expect((await acme.owner.client.post(security(`/domains/${id}/verify`))).status).toBe(204);

    const theirs = (await other.owner.client.post(`${other.path}/security/domains`, { domain: "acme.test" })).body;
    const their = (await other.owner.client.get(`${other.path}/security`)).body.domains[0];
    expect(their.recordValue).not.toBe(record.recordValue);
    dns.set(their.recordName, their.recordValue);
    expect((await other.owner.client.post(`${other.path}/security/domains/${theirs.id}/verify`)).body.error.code).toBe("DOMAIN_TAKEN");
    // Nobody else's settings are reachable, and the secret never comes back.
    expect((await other.owner.client.get(security())).status).toBe(404);
    expect(JSON.stringify((await acme.owner.client.get(security())).body)).not.toContain("shh");
  });

  it("creates the account and membership for a new person, and signs them in", async () => {
    const { client, at } = await signIn("nia@acme.test", { email: "nia@acme.test", email_verified: true, name: "Nia New" });
    expect(at).toBe("/w/acme-ltd");
    expect((await client.get(acme.path)).status).toBe(200);
    expect((await client.get(other.path)).status).toBe(404);
  });

  it("refuses replayed or forged answers and other domains", async () => {
    const who = { email: "nia@acme.test", email_verified: true };
    expect((await signIn("nia@acme.test", who, { state: "forged" })).at).toBe("/login?sso=failed");
    expect((await signIn("nia@acme.test", who, { nonce: "forged" })).at).toBe("/login?sso=failed");
    // The provider cannot vouch for someone at another domain, such as the other organization's owner.
    const stolen = await signIn("nia@acme.test", { email: other.owner.email, email_verified: true });
    expect(stolen.at).toBe("/login?sso=domain");
    expect((await stolen.client.get("/me")).status).toBe(401);
    expect((await signIn("nia@acme.test", { email: "nia@acme.test", email_verified: false })).at).toBe("/login?sso=failed");
    expect((await new Client(base).get("/auth/sso/callback?code=x&state=y")).headers.get("location")).toContain("sso=failed");
  });

  it("hands a native app a ticket only its own verifier can use", async () => {
    const verifier = "v".repeat(43);
    const client = new Client(base);
    claims = { email: "nia@acme.test", email_verified: true };
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const to = new URL((await client.get(`/auth/sso/start?email=nia@acme.test&app_challenge=${challenge}`)).headers.get("location")!);
    const code = randomUUID();
    codes.set(code, { nonce: to.searchParams.get("nonce")!, challenge: to.searchParams.get("code_challenge")! });
    const back = new URL((await client.get(`/auth/sso/callback?code=${code}&state=${to.searchParams.get("state")}`)).headers.get("location")!);
    expect(back.protocol).toBe("persend:");
    expect((await client.get("/me")).status).toBe(401);

    const exchange = (v: string) => new Client(base).post("/auth/sso/token", { ticket: back.searchParams.get("ticket"), verifier: v, device: { platform: "android" } });
    expect((await exchange("w".repeat(43))).status).toBe(401);
    const done = await exchange(verifier);
    expect(done.status).toBe(200);
    const res = await fetch(`${h.base}${acme.path}`, { headers: { authorization: `Bearer ${done.body.accessToken}` } });
    expect(res.status).toBe(200);
  });

  it("still asks for a second factor the person set up, and can be made compulsory", async () => {
    const zed = await signIn("zed@acme.test", { email: "zed@acme.test", email_verified: true });
    const setup = await zed.client.post("/me/two-factor/setup", { password: "" });
    await zed.client.post("/me/two-factor/enable", { code: totp(setup.body.secret, step()) });
    const again = await signIn("zed@acme.test", { email: "zed@acme.test", email_verified: true });
    expect(again.at).toBe("/login?sso=code");
    expect((await again.client.get("/me")).status).toBe(401);
    expect((await again.client.post("/auth/sso/two-factor", { code: totp(setup.body.secret, step() + 1) })).body.slug).toBe("acme-ltd");
    expect((await again.client.get(acme.path)).status).toBe(200);

    const pat = await acme.join("pat", "employee");
    expect((await put("/policy", { requireTwoFactor: false, requireSso: true })).status).toBe(204);
    expect((await pat.client.get(acme.path)).body.error.code).toBe("SSO_REQUIRED");
    expect((await acme.owner.client.get(acme.path)).status).toBe(200);
    expect((await again.client.get(acme.path)).status).toBe(200);
    await put("/policy", { requireTwoFactor: false, requireSso: false });
  });
});

describe("integrations", () => {
  const say = async (text: string, channelType?: string) => {
    const owner = acme.owner.client;
    const id = channelType
      ? (await owner.post(`${acme.path}/channels`, { name: `c-${randomUUID().slice(0, 8)}`, type: channelType })).body.id
      : ((await owner.get(`${acme.path}/channels`)).body as { id: string; name: string }[]).find((c) => c.name === "general")!.id;
    const res = await local(owner).post(`${acme.path}/conversations/${id}/messages`, {
      clientMessageId: randomUUID(), content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
    });
    expect(res.status).toBe(201);
    return { conversationId: id as string, messageId: res.body.id as string };
  };

  it("sends signed webhooks for open channels only", async () => {
    const owner = local(acme.owner.client);
    const { secret } = (await owner.post(`${acme.path}/webhooks`, { url: `${receiver}/hook` })).body;
    await say("secret plans", "PRIVATE");
    await say("hello integrations");
    await expect.poll(() => hooks.length, { timeout: 10_000 }).toBe(1);
    const [{ body, signature }] = hooks as [(typeof hooks)[number]];
    expect(JSON.parse(body)).toMatchObject({ type: "message.created", data: { plainText: "hello integrations" } });
    const [t, v1] = signature.split(",").map((p) => p.split("=")[1]!);
    expect(v1).toBe(createHmac("sha256", secret).update(`${t}.${body}`).digest("hex"));
    expect((await acme.owner.client.get(`${acme.path}/webhooks`)).body[0].deliveries[0]).toMatchObject({ status: "SENT", responseStatus: 204 });
    expect((await other.owner.client.get(`${other.path}/webhooks`)).body).toEqual([]);
  });

  it("refuses private addresses unless the server allows them", async () => {
    const res = await acme.owner.client.post(`${acme.path}/webhooks`, { url: "http://127.0.0.1/x" });
    expect(res.body.error.code).toBe("HTTPS_REQUIRED");
    for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.0.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) expect(isPrivateAddress(address), address).toBe(true);
    for (const address of ["8.8.8.8", "2606:4700::1111"]) expect(isPrivateAddress(address), address).toBe(false);
  });

  it("gives an API key read access to its own organization only, until revoked", async () => {
    const { key } = (await acme.owner.client.post(`${acme.path}/api-keys`, { name: "reporting" })).body;
    const call = async (path: string, token = key) => {
      const res = await fetch(`${h.base}/external${path}`, { headers: { authorization: `Bearer ${token}` } });
      return { status: res.status, body: await res.json() };
    };
    const channels = (await call("/channels")).body as { id: string; name: string }[];
    expect(channels.map((c) => c.name)).toEqual(["general"]);
    expect((await call(`/channels/${channels[0]!.id}/messages`)).body.map((m: { plainText: string }) => m.plainText)).toContain("hello integrations");
    const theirs = ((await other.owner.client.get(`${other.path}/channels`)).body as { id: string }[])[0]!.id;
    expect((await call(`/channels/${theirs}/messages`)).status).toBe(404);
    expect((await call("/channels", `ps_${"x".repeat(43)}`)).status).toBe(401);
    // A key is not a session.
    expect((await fetch(`${h.base}${acme.path}`, { headers: { authorization: `Bearer ${key}` } })).status).toBe(401);
    const stored = await h.db.platform.apiKey.findFirstOrThrow();
    expect(stored.keyHash).not.toContain(key.slice(3));
    await acme.owner.client.request("DELETE", `${acme.path}/api-keys/${stored.id}`);
    expect((await call("/channels")).status).toBe(401);
  });

  it("exports the organization without private conversations", async () => {
    const res = await fetch(`${h.base}${acme.path}/export`, { headers: { cookie: [...acme.owner.client.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } });
    const text = await res.text();
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(text).toContain("hello integrations");
    expect(text).not.toContain("secret plans");
    expect(text).not.toContain(other.owner.email);
    expect(JSON.parse(text.trim().split("\n").at(-1)!)).toEqual({ type: "end", complete: true });
    const eve = await acme.join("eve", "employee");
    expect((await eve.client.get(`${acme.path}/export`)).status).toBe(403);
    expect((await other.owner.client.get(`${acme.path}/export`)).status).toBe(404);
    expect((await eve.client.get(`${acme.path}/security`)).status).toBe(403);
    expect((await eve.client.get(`${acme.path}/api-keys`)).status).toBe(403);
  });

  it("removes content older than the retention period, only where one is set", async () => {
    const old = await say("to be forgotten");
    const fresh = await say("still here");
    const theirs = await h.db.platform.message.count({ where: { organizationId: other.id, deletedAt: null } });
    await h.db.platform.message.update({ where: { id: old.messageId }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
    expect((await acme.owner.client.request("PUT", `${acme.path}/security/retention`, { messageRetentionDays: 30, fileRetentionDays: null })).status).toBe(204);
    await new RetentionService(h.db, { put: async () => {}, get: async () => null, delete: async () => {} }).run();
    expect(await h.db.platform.message.findUniqueOrThrow({ where: { id: old.messageId } })).toMatchObject({ plainText: "", content: {} });
    expect((await h.db.platform.message.findUniqueOrThrow({ where: { id: fresh.messageId } })).plainText).toBe("still here");
    expect(await h.db.platform.message.count({ where: { organizationId: other.id, deletedAt: null } })).toBe(theirs);
  });
});
