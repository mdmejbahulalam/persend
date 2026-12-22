// A native app: no cookies, no Origin header, bearer tokens only.
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseServerEnv } from "@persend/shared";
import { generateKeyPair, exportPKCS8 } from "jose";
import { io, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generate } from "../scripts/contracts.mjs";
import { fcmPush } from "../src/providers/push.js";
import { PASSWORD, startHarness } from "./harness.js";

const pushes: { token: string; title: string; data: Record<string, string> }[] = [];
const sockets: Socket[] = [];
let h: Awaited<ReturnType<typeof startHarness>>;
let acme: Awaited<ReturnType<typeof h.organization>>;
let ben: Awaited<ReturnType<typeof acme.join>>;

beforeAll(async () => {
  h = await startHarness({ meetings: null, payments: null, push: { send: async (token, message) => (pushes.push({ token, ...message }), token.startsWith("dead") ? "gone" : "sent") } });
  acme = await h.organization("acme");
  ben = await acme.join("ben", "employee");
}, 120_000);
afterAll(async () => {
  for (const s of sockets) s.close();
  await h.stop();
});

async function call(method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(h.base + path, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}
const signIn = async (email: string) => {
  const res = await call("POST", "/auth/token", undefined, { email, password: PASSWORD, device: { platform: "ios", name: "Test phone" } });
  expect(res.status).toBe(200);
  expect(res.headers.getSetCookie()).toEqual([]);
  return res.body as { accessToken: string; refreshToken: string };
};
const connect = (auth: object, options: object = {}) => new Promise<Socket>((resolve, reject) => {
  const socket = io(new URL(h.base).origin, { transports: ["websocket"], reconnection: false, auth, ...options });
  sockets.push(socket);
  socket.on("connect", () => resolve(socket)).on("connect_error", reject);
});
const direct = async () => (await acme.owner.client.post(`${acme.path}/direct`, { memberIds: [ben.memberId] })).body.id as string;
const say = async (token: string, conversationId: string, text: string) =>
  call("POST", `${acme.path}/conversations/${conversationId}/messages`, token, {
    clientMessageId: randomUUID(), content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
  });

describe("native clients", () => {
  it("sign in, act and rotate tokens without cookies or CSRF", async () => {
    const tokens = await signIn(ben.email);
    expect((await call("GET", "/me", tokens.accessToken)).body.user.email).toBe(ben.email);
    expect((await say(tokens.accessToken, await direct(), "from my phone")).status).toBe(201);

    const next = await call("POST", "/auth/token/refresh", undefined, { refreshToken: tokens.refreshToken });
    expect(next.status).toBe(200);
    expect(next.body.refreshToken).not.toBe(tokens.refreshToken);
    expect((await call("POST", "/auth/token/revoke", undefined, { refreshToken: next.body.refreshToken })).status).toBe(204);
    expect((await call("GET", "/me", next.body.accessToken)).status).toBe(401);
  });

  it("do not weaken the browser's protections", async () => {
    // A cookie session still needs its CSRF header, and a bad bearer token does not fall back to cookies.
    const cookie = [...ben.client.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    expect((await call("PATCH", "/me/profile", undefined, {}, { cookie })).body.error.code).toBe("CSRF_FAILED");
    expect((await call("GET", "/me", "nonsense", undefined, { cookie })).status).toBe(401);
    const { accessToken } = await signIn(ben.email);
    expect((await call("GET", "/me", accessToken, undefined, { origin: "https://evil.example" })).status).toBe(200);
    expect((await call("POST", "/auth/token", undefined, { email: ben.email, password: PASSWORD, device: { platform: "ios" } }, { origin: "https://evil.example" })).body.error.code).toBe("BAD_ORIGIN");
    // Cookies alone never open a socket without the web app's Origin.
    await expect(connect({}, { extraHeaders: { cookie } })).rejects.toThrow("UNAUTHENTICATED");
    await expect(connect({ token: "nonsense" })).rejects.toThrow("UNAUTHENTICATED");
  });

  it("receive live events, and push only while not connected", async () => {
    const owner = await signIn(acme.owner.email);
    const phone = await signIn(ben.email);
    const conversation = await direct();
    expect((await call("PUT", "/me/device/push-token", phone.accessToken, { pushToken: "device-token-ben" })).body).toEqual({ pushAvailable: true });
    expect((await ben.client.request("PUT", "/me/device/push-token", { pushToken: "a-browser-token" })).body.error.code).toBe("NOT_A_DEVICE");

    const socket = await connect({ token: phone.accessToken });
    await socket.emitWithAck("workspace:join", { organizationId: acme.id });
    const received = new Promise<{ data: { conversationId: string } }>((resolve) => socket.once("message:created", resolve));
    await say(owner.accessToken, conversation, "are you there?");
    expect((await received).data.conversationId).toBe(conversation);
    expect(pushes).toHaveLength(0);
    socket.close();

    // A conversation that is already unread does not buzz again, so mark it read first.
    await h.db.platform.notification.updateMany({ data: { readAt: new Date() } });
    pushes.length = 0;
    await say(owner.accessToken, conversation, "secret words");
    await expect.poll(() => pushes.length, { timeout: 5000 }).toBe(1);
    expect(pushes[0]).toMatchObject({ token: "device-token-ben", title: "You have a direct message" });
    expect(JSON.stringify(pushes[0])).not.toContain("secret words");

    // Signing out stops them.
    await call("POST", "/auth/token/revoke", undefined, { refreshToken: phone.refreshToken });
    await h.db.platform.notification.updateMany({ data: { readAt: new Date() } });
    pushes.length = 0;
    await say(owner.accessToken, conversation, "gone home");
    await new Promise((r) => setTimeout(r, 300));
    expect(pushes).toHaveLength(0);
  });
});

describe("push delivery", () => {
  it("signs in to Firebase once and reports dead devices", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fcm-"));
    const file = join(dir, "key.json");
    const { privateKey } = await generateKeyPair("RS256", { extractable: true });
    writeFileSync(file, JSON.stringify({ project_id: "p1", client_email: "svc@p1.example", private_key: await exportPKCS8(privateKey) }));
    const calls: string[] = [];
    const push = fcmPush(parseServerEnv({ DATABASE_URL: "postgresql://x@localhost/x", JWT_SECRET: "j".repeat(40), FCM_SERVICE_ACCOUNT_FILE: file }), (async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url.includes("oauth2")) return Response.json({ access_token: "at", expires_in: 3600 });
      return new Response(null, { status: String(init.body).includes("dead") ? 404 : 200 });
    }) as typeof fetch)!;
    expect(await push.send("live", { title: "t", data: {} })).toBe("sent");
    expect(await push.send("dead", { title: "t", data: {} })).toBe("gone");
    expect(calls.filter((c) => c.includes("oauth2"))).toHaveLength(1);
    expect(calls[1]).toBe("https://fcm.googleapis.com/v1/projects/p1/messages:send");
  });
});

describe("published definitions", () => {
  it("match the code (run `npm run contracts` after changing the API)", async () => {
    const generated = Object.entries(generate());
    // Generating blocks for seconds; let fetch notice connections the server closed meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 100));
    for (const [name, content] of generated) {
      expect(readFileSync(new URL(`../contract/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n") === content, `${name} is out of date`).toBe(true);
      const served = await call("GET", `/${name}`);
      expect(served.status).toBe(200);
    }
  }, 120_000);
});
