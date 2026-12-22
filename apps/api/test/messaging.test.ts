import { randomUUID } from "node:crypto";
import type { RichNode } from "@persend/shared";
import { io, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "./client.js";
import { startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
let acme: Awaited<ReturnType<typeof h.organization>>;
let other: Awaited<ReturnType<typeof h.organization>>;
let ana: Awaited<ReturnType<typeof acme.join>>;
let ben: Awaited<ReturnType<typeof acme.join>>;
let guest: Awaited<ReturnType<typeof acme.join>>;
let general: string;
const sockets: Socket[] = [];

const doc = (...content: RichNode[]): RichNode => ({ type: "doc", content: [{ type: "paragraph", content }] });
const text = (value: string): RichNode => ({ type: "text", text: value });
const mention = (id: string, label = "x"): RichNode => ({ type: "mention", attrs: { id, label } });

const send = (client: Client, conversation: string, content: RichNode | string, extra: object = {}) =>
  client.post(`${acme.path}/conversations/${conversation}/messages`, {
    clientMessageId: randomUUID(), content: typeof content === "string" ? doc(text(content)) : content, ...extra,
  });
const conversations = async (client: Client) => (await client.get(`${acme.path}/conversations`)).body as any[];
const channel = async (client: Client, name: string, type = "PUBLIC") =>
  (await client.post(`${acme.path}/channels`, { name, type })).body as { id: string };

/** A connected, workspace-joined socket that records what it receives. */
async function connect(client: Client, organizationId = acme.id, origin = "http://localhost:3000") {
  const socket = io(h.base.replace("/api/v1", ""), {
    path: "/socket.io", addTrailingSlash: false, transports: ["websocket"], reconnection: false,
    extraHeaders: { origin, cookie: [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
  });
  sockets.push(socket);
  const events: { name: string; data: any }[] = [];
  socket.onAny((name, envelope) => events.push({ name, data: envelope.data }));
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
  const emit = (name: string, payload: object) => socket.timeout(5000).emitWithAck(name, payload);
  const joined = await emit("workspace:join", { organizationId });
  const next = async (name: string, match: (data: any) => boolean = () => true) => {
    for (let i = 0; i < 100; i++) {
      const found = events.find((e) => e.name === name && match(e.data));
      if (found) return found.data;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error(`no ${name} event`);
  };
  return { socket, events, emit, next, joined };
}
const settle = () => new Promise((r) => setTimeout(r, 300));

beforeAll(async () => {
  h = await startHarness();
  acme = await h.organization("acme");
  other = await h.organization("other");
  ana = await acme.join("ana", "employee");
  ben = await acme.join("ben", "employee");
  guest = await acme.join("gus", "guest");
  general = (await conversations(ana.client)).find((c) => c.name === "general").id;
}, 120_000);

afterAll(async () => {
  for (const socket of sockets) socket.close();
  await h?.stop();
});

describe("channels", () => {
  it("puts every member except guests in #general", async () => {
    expect((await conversations(acme.owner.client)).map((c) => c.name)).toEqual(["general"]);
    expect((await conversations(ben.client)).map((c) => c.name)).toEqual(["general"]);
    expect(await conversations(guest.client)).toEqual([]);
    expect((await guest.client.get(`${acme.path}/channels`)).body).toEqual([]);
    expect((await guest.client.post(`${acme.path}/conversations/${general}/join`)).status).toBe(404);
    expect((await ana.client.delete(`${acme.path}/conversations/${general}/members/${ana.memberId}`)).status).toBe(409);
  });

  it("lets people find and join public channels but never private ones", async () => {
    const open = await channel(ana.client, "open-room");
    const secret = await channel(ana.client, "secret-room", "PRIVATE");
    const browse = async () => ((await ben.client.get(`${acme.path}/channels`)).body as any[]).map((c) => c.name);
    expect(await browse()).toContain("open-room");
    expect(await browse()).not.toContain("secret-room");

    for (const [method, path] of [["get", ""], ["get", "/messages"], ["get", "/pins"], ["post", "/join"]] as const) {
      expect((await ben.client[method](`${acme.path}/conversations/${secret.id}${path}`)).status, path).toBe(404);
    }
    expect((await send(ben.client, secret.id, "let me in")).status).toBe(404);
    // An owner holds channel.manage, which still does not open a private channel they are not in.
    expect((await acme.owner.client.get(`${acme.path}/conversations/${secret.id}/messages`)).status).toBe(404);

    expect((await ben.client.get(`${acme.path}/conversations/${open.id}/messages`)).status).toBe(404);
    expect((await ben.client.post(`${acme.path}/conversations/${open.id}/join`)).status).toBe(204);
    expect((await send(ben.client, open.id, "hello")).status).toBe(201);
    expect((await ben.client.patch(`${acme.path}/conversations/${open.id}`, { name: "mine-now" })).status).toBe(403);
  });

  it("only lets announcers post in announcement channels", async () => {
    expect((await ana.client.post(`${acme.path}/channels`, { name: "news", type: "ANNOUNCEMENT" })).status).toBe(403);
    const news = await channel(acme.owner.client, "news", "ANNOUNCEMENT");
    await ana.client.post(`${acme.path}/conversations/${news.id}/join`);
    expect((await send(ana.client, news.id, "me too")).status).toBe(403);
    expect((await send(acme.owner.client, news.id, "hear ye")).status).toBe(201);
  });

  it("stops posting once archived, and rejects duplicate names", async () => {
    const room = await channel(ana.client, "short-lived");
    expect((await ana.client.post(`${acme.path}/channels`, { name: "short-lived" })).status).toBe(409);
    await ana.client.patch(`${acme.path}/conversations/${room.id}`, { archived: true });
    expect((await send(ana.client, room.id, "too late")).status).toBe(403);
  });
});

describe("messages", () => {
  it("numbers messages in order and ignores a retried send", async () => {
    const room = await channel(ana.client, "ordering");
    await Promise.all(Array.from({ length: 8 }, (_, i) => send(ana.client, room.id, `n${i}`)));
    const id = randomUUID();
    const body = { clientMessageId: id, content: doc(text("once")) };
    const url = `${acme.path}/conversations/${room.id}/messages`;
    const [first, second] = await Promise.all([ana.client.post(url, body), ana.client.post(url, body)]);
    expect(second.body.id).toBe(first.body.id);
    const list = (await ana.client.get(`${url}?limit=100`)).body.data as any[];
    expect(list.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const page = (await ana.client.get(`${url}?limit=4`)).body;
    expect(page.data.map((m: any) => m.seq)).toEqual([6, 7, 8, 9]);
    expect(page.nextBeforeSeq).toBe(6);
  });

  it("stores only allowed content and tells the truth about mentions", async () => {
    for (const bad of [
      doc({ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }),
      doc({ type: "image", attrs: { src: "https://tracker.example/p.gif" } } as RichNode),
      doc(text("   ")),
      doc(text("x".repeat(8001))),
    ]) {
      expect((await send(ana.client, general, bad)).status).toBe(400);
    }
    const sent = await send(ana.client, general, doc(text("hi "), mention(ben.memberId, "Chief Executive"), text(" "), mention(other.owner.memberId, "outsider")));
    const [, second, , fourth] = sent.body.content.content[0].content;
    expect(second.attrs.label).toBe("ben");
    expect(fourth).toEqual({ type: "text", text: "@outsider" });
    const mine = (await conversations(ben.client)).find((c) => c.id === general);
    expect(mine.mentionCount).toBe(1);
    expect(mine.unreadCount).toBeGreaterThan(0);
  });

  it("supports replies, reactions and pins", async () => {
    const root = (await send(ana.client, general, "question")).body;
    const reply = await send(ben.client, general, "answer", { threadRootId: root.id });
    expect(reply.status).toBe(201);
    expect((await send(ben.client, general, "nested", { threadRootId: reply.body.id })).status).toBe(404);
    await ben.client.put(`${acme.path}/messages/${root.id}/reactions`, { emoji: "👍", on: true });
    await ben.client.put(`${acme.path}/messages/${root.id}/reactions`, { emoji: "👍", on: true });
    await ana.client.put(`${acme.path}/messages/${root.id}/pin`, { on: true });
    const thread = (await ana.client.get(`${acme.path}/messages/${reply.body.id}/thread`)).body;
    expect(thread.root).toMatchObject({ id: root.id, replyCount: 1, pinned: true, reactions: [{ emoji: "👍", memberIds: [ben.memberId] }] });
    expect(thread.replies).toHaveLength(1);
    const list = (await ana.client.get(`${acme.path}/conversations/${general}/messages`)).body.data as any[];
    expect(list.map((m) => m.id)).not.toContain(reply.body.id);
    expect((await ben.client.put(`${acme.path}/messages/${root.id}/reactions`, { emoji: "<b>", on: true })).status).toBe(400);
  });

  it("lets only the author edit, and author or moderator delete", async () => {
    const message = (await send(ana.client, general, "draft")).body;
    expect((await ben.client.patch(`${acme.path}/messages/${message.id}`, { content: doc(text("hijack")) })).status).toBe(403);
    expect((await ben.client.delete(`${acme.path}/messages/${message.id}`)).status).toBe(403);
    expect((await ana.client.patch(`${acme.path}/messages/${message.id}`, { content: doc(text("final")) })).body.editedAt).toBeTruthy();
    expect((await acme.owner.client.delete(`${acme.path}/messages/${message.id}`)).status).toBe(204);
    const stored = await h.db.platform.message.findUniqueOrThrow({ where: { id: message.id } });
    expect(stored.plainText).toBe("");
    const list = (await ana.client.get(`${acme.path}/conversations/${general}/messages`)).body.data as any[];
    expect(list.find((m) => m.id === message.id)).toMatchObject({ content: null, reactions: [] });
  });

  it("keeps direct messages between the people in them", async () => {
    const open = () => ana.client.post(`${acme.path}/direct`, { memberIds: [ben.memberId] });
    const dm = (await open()).body;
    expect((await open()).body.id).toBe(dm.id);
    expect((await ben.client.post(`${acme.path}/direct`, { memberIds: [ana.memberId] })).body.id).toBe(dm.id);
    await send(ana.client, dm.id, "between us");
    expect((await acme.owner.client.get(`${acme.path}/conversations/${dm.id}/messages`)).status).toBe(404);
    expect((await acme.owner.client.post(`${acme.path}/conversations/${dm.id}/members`, { memberIds: [acme.owner.memberId] })).status).toBe(404);
    expect((await ana.client.post(`${acme.path}/conversations/${dm.id}/members`, { memberIds: [guest.memberId] })).status).toBe(409);
    expect((await guest.client.post(`${acme.path}/direct`, { memberIds: [ana.memberId] })).status).toBe(403);
    expect((await ana.client.post(`${acme.path}/direct`, { memberIds: [other.owner.memberId] })).status).toBe(404);
  });
});

describe("tenant isolation", () => {
  it("hides conversations and messages from other organizations", async () => {
    const message = (await send(ana.client, general, "internal")).body;
    const outsider = other.owner.client;
    for (const path of [`${acme.path}/conversations`, `${acme.path}/channels`, `${acme.path}/conversations/${general}/messages`]) {
      expect((await outsider.get(path)).status).toBe(404);
    }
    // Real ids of another tenant, addressed through the outsider's own organization.
    expect((await outsider.get(`${other.path}/conversations/${general}/messages`)).status).toBe(404);
    expect((await outsider.get(`${other.path}/messages/${message.id}/thread`)).status).toBe(404);
    expect((await outsider.delete(`${other.path}/messages/${message.id}`)).status).toBe(404);
    expect((await outsider.post(`${other.path}/conversations/${general}/join`)).status).toBe(404);
  });
});

describe("real time", () => {
  it("refuses unauthenticated, cross-origin and cross-tenant connections", async () => {
    await expect(connect({ cookies: new Map() } as unknown as Client)).rejects.toThrow();
    await expect(connect(ana.client, acme.id, "https://evil.example")).rejects.toThrow();
    const stranger = await connect(other.owner.client, acme.id);
    expect(stranger.joined.ok).toBe(false);
    await send(ana.client, general, "not for strangers");
    await settle();
    expect(stranger.events).toEqual([]);
  });

  it("delivers messages, typing, presence and receipts to the right people", async () => {
    const a = await connect(ana.client);
    const b = await connect(ben.client);
    const g = await connect(guest.client);
    expect((await a.next("presence:changed", (d) => d.memberId === ben.memberId)).presence).toBe("AVAILABLE");

    const dm = (await ana.client.post(`${acme.path}/direct`, { memberIds: [ben.memberId] })).body;
    const sent = (await send(ana.client, dm.id, "live")).body;
    expect((await b.next("message:created", (d) => d.id === sent.id)).seq).toBe(sent.seq);
    expect((await b.emit("typing:start", { conversationId: dm.id })).ok).toBe(true);
    expect((await a.next("typing:changed")).memberId).toBe(ben.memberId);
    await b.emit("read:mark", { conversationId: dm.id, seq: 9999 });
    expect((await a.next("read:updated")).seq).toBe(sent.seq);
    await settle();
    expect(g.events.filter((e) => e.name !== "presence:changed")).toEqual([]);
    expect((await g.emit("typing:start", { conversationId: dm.id })).ok).toBe(false);

    await ben.client.put("/me/status", { status: "DND" });
    expect((await a.next("presence:changed", (d) => d.presence === "DND")).memberId).toBe(ben.memberId);
    await ben.client.put("/me/status", { status: null });
  });

  it("stops delivering as soon as access is taken away", async () => {
    const room = await channel(ana.client, "revoking", "PRIVATE");
    await ana.client.post(`${acme.path}/conversations/${room.id}/members`, { memberIds: [ben.memberId] });
    const b = await connect(ben.client);
    await send(ana.client, room.id, "while in");
    await b.next("message:created", (d) => d.conversationId === room.id);
    await ana.client.delete(`${acme.path}/conversations/${room.id}/members/${ben.memberId}`);
    b.events.length = 0;
    await send(ana.client, room.id, "after removal");
    await settle();
    expect(b.events.filter((e) => e.name === "message:created")).toEqual([]);

    await acme.owner.client.put(`${acme.path}/members/${ben.memberId}/status`, { status: "SUSPENDED" });
    await settle();
    expect(b.socket.connected).toBe(false);
    await acme.owner.client.put(`${acme.path}/members/${ben.memberId}/status`, { status: "ACTIVE" });

    const a = await connect(ana.client);
    await ana.client.post("/auth/logout");
    await settle();
    expect(a.socket.connected).toBe(false);
  });
});
