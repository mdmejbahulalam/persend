import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inQuietHours } from "../src/workplace/notifications.service.js";
import { parseSearch } from "../src/workplace/search.parse.js";
import type { Client } from "./client.js";
import { startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
let acme: Awaited<ReturnType<typeof h.organization>>;
let other: Awaited<ReturnType<typeof h.organization>>;
let ana: Awaited<ReturnType<typeof acme.join>>;
let ben: Awaited<ReturnType<typeof acme.join>>;
let guest: Awaited<ReturnType<typeof acme.join>>;
let lead: Awaited<ReturnType<typeof acme.join>>;
let general: string;
let secret: string;

const doc = (value: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: value }] }] });
const empty = { type: "doc", content: [{ type: "paragraph" }] };
const mentionDoc = (id: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "mention", attrs: { id, label: "x" } }] }] });
const send = (client: Client, conversation: string, content: object, extra: object = {}) =>
  client.post(`${acme.path}/conversations/${conversation}/messages`, { clientMessageId: randomUUID(), content, ...extra });
const notifications = async (client: Client) => (await client.get(`${acme.path}/notifications`)).body as { data: any[]; unread: number };
const search = async (client: Client, q: string) => (await client.get(`${acme.path}/search?q=${encodeURIComponent(q)}`)).body;
const upload = (client: Client, name: string, data: Uint8Array<ArrayBuffer>, path = acme.path) => {
  const form = new FormData();
  form.append("file", new Blob([data]), name);
  return client.request("POST", `${path}/files`, form);
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const bytes = (value: string) => new TextEncoder().encode(value);

beforeAll(async () => {
  h = await startHarness();
  acme = await h.organization("acme");
  other = await h.organization("other");
  ana = await acme.join("ana", "employee");
  ben = await acme.join("ben", "employee");
  guest = await acme.join("gus", "guest");
  lead = await acme.join("lea", "team_lead");
  general = (await ana.client.get(`${acme.path}/conversations`)).body.find((c: any) => c.name === "general").id;
  secret = (await ana.client.post(`${acme.path}/channels`, { name: "secret", type: "PRIVATE" })).body.id;
}, 120_000);
afterAll(() => h?.stop());

describe("notifications", () => {
  it("tells the person mentioned, and only them, and clears on reading", async () => {
    await send(ana.client, general, mentionDoc(ben.memberId));
    const list = await notifications(ben.client);
    expect(list.unread).toBe(1);
    expect(list.data[0]).toMatchObject({ type: "MENTION", title: "ana mentioned you in #general" });
    expect((await notifications(ana.client)).unread).toBe(0);
    expect((await notifications(lead.client)).unread).toBe(0);
    // Offline, so an email goes out, without the message text in it.
    expect(h.mails.filter((m) => m.to === ben.email && m.subject.includes("mentioned"))).toHaveLength(1);
    await ben.client.post(`${acme.path}/notifications/read`, {});
    expect((await notifications(ben.client)).unread).toBe(0);
  });

  it("does not notify about a private channel someone is not in", async () => {
    const before = (await notifications(ben.client)).data.length;
    await send(ana.client, secret, mentionDoc(ben.memberId));
    expect((await notifications(ben.client)).data).toHaveLength(before);
  });

  it("collapses direct messages, honours muting and removes deleted text", async () => {
    const dm = (await ana.client.post(`${acme.path}/direct`, { memberIds: [ben.memberId] })).body.id;
    await send(ana.client, dm, doc("first"));
    const second = (await send(ana.client, dm, doc("second"))).body;
    let mine = (await notifications(ben.client)).data.filter((n) => n.type === "DIRECT_MESSAGE");
    expect(mine).toHaveLength(1);
    expect(mine[0].preview).toBe("second");
    await ana.client.delete(`${acme.path}/messages/${second.id}`);
    expect((await notifications(ben.client)).data.filter((n) => n.type === "DIRECT_MESSAGE")).toHaveLength(0);

    await ben.client.put(`${acme.path}/conversations/${dm}/preferences`, { level: null, muteMinutes: 60 });
    await send(ana.client, dm, doc("muted"));
    mine = (await notifications(ben.client)).data.filter((n) => n.type === "DIRECT_MESSAGE");
    expect(mine).toHaveLength(0);
  });

  it("keeps quiet hours that run past midnight", () => {
    const at = (time: string) => new Date(`2026-01-01T${time}:00Z`);
    expect(inQuietHours("22:00", "07:00", "UTC", at("23:30"))).toBe(true);
    expect(inQuietHours("22:00", "07:00", "UTC", at("06:59"))).toBe(true);
    expect(inQuietHours("22:00", "07:00", "UTC", at("12:00"))).toBe(false);
    expect(inQuietHours("22:00", "07:00", "Not/AZone", at("23:30"))).toBe(false);
  });
});

describe("files", () => {
  it("lets only the uploader and people it was shared with open a file", async () => {
    const file = (await upload(ana.client, "plan.txt", bytes("<script>alert(1)</script>"))).body;
    const url = `${acme.path}/files/${file.id}/content`;
    expect(file).toMatchObject({ name: "plan.txt", isImage: false, mimeType: "application/octet-stream" });
    expect((await ben.client.get(url)).status).toBe(404);
    // Knowing the id is not enough to attach or save it.
    expect((await send(ben.client, general, doc("mine"), { fileIds: [file.id] })).status).toBe(404);
    expect((await ben.client.post(`${acme.path}/saved`, { type: "FILE", fileId: file.id })).status).toBe(404);
    // Not even the owner of the organization.
    expect((await acme.owner.client.get(url)).status).toBe(404);

    const message = (await send(ana.client, secret, doc("see attached"), { fileIds: [file.id] })).body;
    expect(message.attachments).toEqual([{ id: file.id, name: "plan.txt", sizeBytes: 25, isImage: false }]);
    expect((await ben.client.get(url)).status).toBe(404);
    await ana.client.post(`${acme.path}/conversations/${secret}/members`, { memberIds: [ben.memberId] });
    const download = await ben.client.get(url);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(download.headers.get("content-security-policy")).toContain("sandbox");

    await ana.client.delete(`${acme.path}/conversations/${secret}/members/${ben.memberId}`);
    expect((await ben.client.get(url)).status).toBe(404);
  });

  it("withdraws a file when the message carrying it is deleted, and lets admins delete it", async () => {
    const file = (await upload(ana.client, "photo.png", PNG)).body;
    expect(file.isImage).toBe(true);
    const message = (await send(ana.client, general, empty, { fileIds: [file.id] })).body;
    const url = `${acme.path}/files/${file.id}/content`;
    expect((await ben.client.get(url)).headers.get("content-type")).toBe("image/png");
    await ana.client.delete(`${acme.path}/messages/${message.id}`);
    expect((await ben.client.get(url)).status).toBe(404);
    expect((await ben.client.delete(`${acme.path}/files/${file.id}`)).status).toBe(404);
    expect((await acme.owner.client.delete(`${acme.path}/files/${file.id}`)).status).toBe(204);
    expect((await ana.client.get(url)).status).toBe(404);
  });

  it("refuses oversized and empty uploads", async () => {
    expect((await upload(ana.client, "big.bin", new Uint8Array(10 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await ana.client.request("POST", `${acme.path}/files`, new FormData())).status).toBe(400);
    expect((await send(ana.client, general, empty)).status).toBe(400);
  });
});

describe("saved items", () => {
  it("are private, and stop showing content you can no longer see", async () => {
    await ana.client.post(`${acme.path}/conversations/${secret}/members`, { memberIds: [ben.memberId] });
    const message = (await send(ana.client, secret, doc("classified plan"))).body;
    expect((await ben.client.post(`${acme.path}/saved`, { type: "MESSAGE", messageId: message.id })).status).toBe(204);
    await ben.client.post(`${acme.path}/saved`, { type: "MESSAGE", messageId: message.id });
    expect((await ben.client.post(`${acme.path}/saved`, { type: "LINK", title: "bad", url: "javascript:alert(1)" })).status).toBe(400);
    let saved = (await ben.client.get(`${acme.path}/saved`)).body;
    expect(saved).toHaveLength(1);
    expect(saved[0].message.content).toEqual(doc("classified plan"));
    expect((await acme.owner.client.get(`${acme.path}/saved`)).body).toEqual([]);
    expect((await ana.client.delete(`${acme.path}/saved/${saved[0].id}`)).status).toBe(404);

    await ana.client.delete(`${acme.path}/conversations/${secret}/members/${ben.memberId}`);
    saved = (await ben.client.get(`${acme.path}/saved`)).body;
    expect(saved[0]).toMatchObject({ message: null, title: "Message no longer available" });
  });
});

describe("teams", () => {
  it("lets leads manage only their own teams", async () => {
    const theirs = (await acme.owner.client.post(`${acme.path}/teams`, { name: "Platform" })).body.id;
    const own = (await lead.client.post(`${acme.path}/teams`, { name: "Design", leadId: ben.memberId })).body.id;
    const teams = (await ana.client.get(`${acme.path}/teams`)).body;
    expect(teams.find((t: any) => t.id === own).lead.id).toBe(lead.memberId);
    expect((await lead.client.put(`${acme.path}/teams/${own}/members`, { memberIds: [ben.memberId] })).status).toBe(204);
    expect((await lead.client.put(`${acme.path}/teams/${theirs}/members`, { memberIds: [ben.memberId] })).status).toBe(403);
    expect((await ana.client.post(`${acme.path}/teams`, { name: "Nope" })).status).toBe(403);
    expect((await acme.owner.client.post(`${acme.path}/teams`, { name: "platform" })).status).toBe(409);
  });
});

describe("announcements", () => {
  const publish = (client: Client, extra: object) => client.post(`${acme.path}/announcements`, { title: "News", body: "Read this", target: "ORGANIZATION", ...extra });
  const titles = async (client: Client) => ((await client.get(`${acme.path}/announcements`)).body as any[]).map((a) => a.title);

  it("reaches only its audience and records acknowledgements", async () => {
    const team = (await acme.owner.client.post(`${acme.path}/teams`, { name: "Audience" })).body.id;
    await acme.owner.client.put(`${acme.path}/teams/${team}/members`, { memberIds: [ana.memberId] });
    expect((await publish(ana.client, {})).status).toBe(403);
    await publish(acme.owner.client, { title: "For all", requiresAck: true });
    const teamOnly = (await publish(acme.owner.client, { title: "Team only", target: "TEAM", targetId: team })).body.id;

    expect(await titles(ana.client)).toEqual(expect.arrayContaining(["For all", "Team only"]));
    expect(await titles(ben.client)).not.toContain("Team only");
    expect(await titles(guest.client)).toEqual([]);
    expect((await ben.client.post(`${acme.path}/announcements/${teamOnly}/acknowledge`)).status).toBe(404);
    expect((await notifications(ben.client)).data.map((n) => n.title)).toContain("For all");

    const forAll = (await ben.client.get(`${acme.path}/announcements`)).body.find((a: any) => a.title === "For all");
    expect(forAll.acknowledgedBy).toBeNull();
    await ben.client.post(`${acme.path}/announcements/${forAll.id}/acknowledge`);
    const seen = (await acme.owner.client.get(`${acme.path}/announcements`)).body.find((a: any) => a.id === forAll.id);
    expect(seen.acknowledgedBy.map((p: any) => p.id)).toEqual([ben.memberId]);
  });

  it("hides scheduled and expired announcements until their time", async () => {
    const soon = new Date(Date.now() + 1500).toISOString();
    await publish(acme.owner.client, { title: "Later", publishAt: soon });
    expect(await titles(ben.client)).not.toContain("Later");
    await new Promise((r) => setTimeout(r, 1700));
    expect(await titles(ben.client)).toContain("Later");
    expect((await publish(acme.owner.client, { title: "Bad", expiresAt: new Date(0).toISOString() })).status).toBe(400);
  });
});

describe("search", () => {
  it("returns only what the searcher may see", async () => {
    await send(ana.client, general, doc("the zebra report is ready https://example.test/zebra"));
    await send(ana.client, secret, doc("zebra acquisition is confidential"));
    await upload(ana.client, "zebra-notes.txt", bytes("z"));

    expect((await search(ana.client, "zebr")).messages).toHaveLength(2);
    const bens = await search(ben.client, "zebra");
    expect(bens.messages.map((m: any) => m.conversationName)).toEqual(["#general"]);
    expect(bens.files).toEqual([]);
    expect((await search(acme.owner.client, "zebra")).messages).toHaveLength(1);
    expect((await search(ben.client, "secret")).channels).toEqual([]);
  });

  it("understands operators and survives hostile input", async () => {
    expect((await search(ana.client, "zebra in:#secret")).messages).toHaveLength(1);
    expect((await search(ana.client, "from:ana has:link")).messages).toHaveLength(1);
    expect((await search(ana.client, "zebra before:2000-01-01")).messages).toEqual([]);
    for (const q of ["'); DROP TABLE messages;--", "& | ! ( ) :*", "from:%", "\\"]) {
      expect((await ana.client.get(`${acme.path}/search?q=${encodeURIComponent(q)}`)).status).toBe(200);
    }
    expect(parseSearch('from:"Amara Okafor" plan')).toMatchObject({ from: "Amara Okafor", terms: "plan:*", filtered: true });
  });
});

describe("tenant isolation", () => {
  it("answers 404 to another organization on every Phase 3 route", async () => {
    const file = (await upload(ana.client, "private.txt", bytes("p"))).body;
    const outsider = other.owner.client;
    for (const route of ["notifications", "notification-preferences", "teams", "files", "saved", "announcements", "search?q=zebra", `files/${file.id}/content`]) {
      expect((await outsider.get(`${acme.path}/${route}`)).status, route).toBe(404);
    }
    // Using their own organization's routes with acme's ids finds nothing either.
    expect((await outsider.get(`${other.path}/files/${file.id}/content`)).status).toBe(404);
    expect((await outsider.post(`${other.path}/saved`, { type: "FILE", fileId: file.id })).status).toBe(404);
    expect((await outsider.post(`${other.path}/teams`, { name: "Theirs", leadId: ana.memberId })).status).toBe(404);
    expect((await outsider.post(`${other.path}/announcements`, { title: "xx", body: "y", target: "TEAM", targetId: randomUUID() })).status).toBe(404);
    expect((await outsider.get(`${other.path}/search?q=zebra`)).body.messages).toEqual([]);
  });
});
