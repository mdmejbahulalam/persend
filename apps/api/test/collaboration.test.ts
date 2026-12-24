import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SchedulerService } from "../src/collaboration/scheduler.service.js";
import { startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
let org: Awaited<ReturnType<typeof h.organization>>;
let other: Awaited<ReturnType<typeof h.organization>>;
let employee: Awaited<ReturnType<typeof org.join>>;
let guest: Awaited<ReturnType<typeof org.join>>;
let channel: string;

const pages: Record<string, string> = {
  "https://example.com/post": `<html><head><title>Fallback</title><meta property="og:title" content="Ship &amp; tell"><meta property="og:description" content="Notes"></head></html>`,
};

const doc = (...content: object[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const words = (text: string) => doc({ type: "text", text });
const send = (who: typeof employee | typeof org.owner, conversationId: string, content: object) =>
  who.client.post(`${org.path}/conversations/${conversationId}/messages`, { clientMessageId: randomUUID(), content });
const list = async (conversationId: string) =>
  (await org.owner.client.get(`${org.path}/conversations/${conversationId}/messages?limit=100`)).body.data as any[];
const soon = (ms: number) => new Date(Date.now() + ms).toISOString();

beforeAll(async () => {
  h = await startHarness({
    linkFetch: async (url) => new Response(pages[url] ?? "", { status: pages[url] ? 200 : 404, headers: { "content-type": "text/html" } }),
  });
  org = await h.organization("collab");
  other = await h.organization("rival");
  employee = await org.join("maker", "employee");
  guest = await org.join("visitor", "guest");
  channel = (await org.owner.client.post(`${org.path}/channels`, { name: "build" })).body.id;
  await employee.client.post(`${org.path}/conversations/${channel}/join`);
}, 120_000);
afterAll(() => h?.stop());

describe("mentions", () => {
  it("counts @channel and @team for the people they reach, and renames forged labels", async () => {
    await send(org.owner, channel, doc({ type: "mention", attrs: { id: "channel", label: "everyone-else" } }, { type: "text", text: " standup" }));
    const mine = (await employee.client.get(`${org.path}/conversations/${channel}`)).body;
    expect(mine.mentionCount).toBe(1);
    expect((await list(channel)).at(-1).content.content[0].content[0].attrs.label).toBe("channel");

    const team = (await org.owner.client.post(`${org.path}/teams`, { name: "Platform" })).body.id;
    await org.owner.client.put(`${org.path}/teams/${team}/members`, { memberIds: [employee.memberId] });
    await send(org.owner, channel, doc({ type: "mention", attrs: { id: team, label: "x" } }));
    expect((await employee.client.get(`${org.path}/conversations/${channel}`)).body.mentionCount).toBe(2);
  });
});

describe("links, forwarding and polls", () => {
  it("adds a preview after sending", async () => {
    const id = (await send(org.owner, channel, words("read https://example.com/post today"))).body.id;
    await expect.poll(async () => (await list(channel)).find((m) => m.id === id).linkPreviews[0]?.title).toBe("Ship & tell");
  });

  it("forwards what the sender can read, and nothing else", async () => {
    const secret = (await org.owner.client.post(`${org.path}/channels`, { name: "leadership", type: "PRIVATE" })).body.id;
    const hidden = (await send(org.owner, secret, words("salary bands"))).body.id;
    const forward = (who: typeof employee, message: string, to: string) =>
      who.client.post(`${org.path}/messages/${message}/forward`, { conversationId: to, clientMessageId: randomUUID(), comment: "see this" });
    expect((await forward(employee, hidden, channel)).status).toBe(404);

    const open = (await send(org.owner, channel, words("launch is Friday"))).body.id;
    const sent = await forward(employee, open, channel);
    expect(sent.status).toBe(201);
    expect(sent.body.forwardedFrom.conversation).toBe("build");
    expect(JSON.stringify(sent.body.content)).toContain("launch is Friday");
  });

  it("moves a single-choice vote and refuses votes once closed", async () => {
    const poll = (await org.owner.client.post(`${org.path}/conversations/${channel}/polls`,
      { clientMessageId: randomUUID(), question: "Lunch?", options: ["Rice", "Noodles"] })).body;
    const vote = (option: number) => employee.client.put(`${org.path}/messages/${poll.id}/poll/vote`, { option, on: true });
    expect((await vote(0)).status).toBe(204);
    expect((await vote(1)).status).toBe(204);
    expect((await list(channel)).find((m) => m.id === poll.id).poll.options.map((o: any) => o.memberIds.length)).toEqual([0, 1]);
    expect((await vote(5)).status).toBe(404);
    expect((await employee.client.post(`${org.path}/messages/${poll.id}/poll/close`)).status).toBe(403);
    expect((await org.owner.client.post(`${org.path}/messages/${poll.id}/poll/close`)).status).toBe(204);
    expect((await vote(0)).status).toBe(409);
    expect((await other.owner.client.put(`${other.path}/messages/${poll.id}/poll/vote`, { option: 0, on: true })).status).toBe(404);
  });
});

describe("drafts, scheduling and reminders", () => {
  it("keeps a draft until the message is sent", async () => {
    const put = (content: object | null) => employee.client.put(`${org.path}/conversations/${channel}/draft`, { content });
    expect((await put(words("half a thought"))).status).toBe(204);
    expect((await employee.client.get(`${org.path}/drafts`)).body).toHaveLength(1);
    expect((await org.owner.client.get(`${org.path}/drafts`)).body).toHaveLength(0);
    await send(employee, channel, words("a whole thought"));
    expect((await employee.client.get(`${org.path}/drafts`)).body).toHaveLength(0);
  });

  it("sends a scheduled message once, when due", async () => {
    const path = `${org.path}/conversations/${channel}/scheduled-messages`;
    expect((await employee.client.post(path, { content: words("too late"), sendAt: soon(-1000) })).status).toBe(400);
    const { id } = (await employee.client.post(path, { content: words("good morning"), sendAt: soon(60_000) })).body;
    expect((await org.owner.client.delete(`${org.path}/scheduled-messages/${id}`)).status).toBe(404);
    expect((await list(channel)).some((m) => JSON.stringify(m.content).includes("good morning"))).toBe(false);

    await h.db.platform.scheduledMessage.update({ where: { id }, data: { sendAt: new Date(Date.now() - 1000) } });
    await scheduler().tick();
    await scheduler().tick();
    expect((await list(channel)).filter((m) => JSON.stringify(m.content).includes("good morning"))).toHaveLength(1);
    expect((await employee.client.get(`${org.path}/scheduled-messages`)).body).toHaveLength(0);
  });

  it("reminds only the person who asked", async () => {
    const id = (await send(org.owner, channel, words("renew the certificate"))).body.id;
    const made = await employee.client.post(`${org.path}/reminders`, { messageId: id, remindAt: soon(60_000) });
    expect(made.status).toBe(201);
    await h.db.platform.reminder.update({ where: { id: made.body.id }, data: { remindAt: new Date(Date.now() - 1000) } });
    await scheduler().tick();
    const seen = (await employee.client.get(`${org.path}/notifications`)).body.data.filter((n: any) => n.type === "REMINDER");
    expect(seen).toHaveLength(1);
    expect(seen[0].preview).toBe("renew the certificate");
  });

  it("clears a status after its time", async () => {
    await employee.client.put("/me/status", { status: "BUSY", customText: "Focus", emoji: "🎧", clearAfterMinutes: 30 });
    expect((await employee.client.get("/me")).body.user.statusEmoji).toBe("🎧");
    await h.db.platform.userStatusState.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await employee.client.get("/me")).body.user.statusEmoji).toBeNull();
    await scheduler().tick();
    expect(await h.db.platform.userStatusState.count({ where: { emoji: { not: null } } })).toBe(0);
  });
});

describe("custom emoji and clips", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  it("can be reacted with only once added, and stays inside the organization", async () => {
    const id = (await send(org.owner, channel, words("done"))).body.id;
    const react = () => employee.client.put(`${org.path}/messages/${id}/reactions`, { emoji: ":party:", on: true });
    expect((await react()).status).toBe(404);
    const form = new FormData();
    form.set("name", "party");
    form.set("file", new Blob([png], { type: "image/png" }), "p.png");
    expect((await employee.client.post(`${org.path}/emojis`, form)).status).toBe(201);
    expect((await react()).status).toBe(204);
    expect((await employee.client.get(`${org.path}/emojis/party/image`)).status).toBe(200);
    expect((await other.owner.client.get(`${org.path}/emojis`)).status).toBe(404);
  });

  it("recognises a recording from its bytes", async () => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2])], { type: "audio/webm" }), "clip.webm");
    const saved = await employee.client.post(`${org.path}/files`, form);
    expect(saved.body.media).toBe("audio");
    const fake = new FormData();
    fake.set("file", new Blob(["<script>"], { type: "audio/webm" }), "x.webm");
    expect((await employee.client.post(`${org.path}/files`, fake)).body.mimeType).toBe("application/octet-stream");
  });
});

describe("incoming webhooks", () => {
  it("post as a named app, and stop when removed", async () => {
    const path = `${org.path}/conversations/${channel}/webhooks`;
    expect((await employee.client.post(path, { name: "CI" })).status).toBe(403);
    const made = (await org.owner.client.post(path, { name: "CI" })).body;
    const url = `${h.base}/hooks/${made.url.split("/hooks/")[1]}`;
    const post = (body: object) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await post({ text: "build passed" })).status).toBe(204);
    const last = (await list(channel)).at(-1);
    expect(last.botName).toBe("CI");
    expect((await post({})).status).toBe(400);
    expect((await org.owner.client.delete(`${path}/${made.id}`)).status).toBe(204);
    expect((await post({ text: "again" })).status).toBe(404);
  });
});

describe("documents", () => {
  it("guards against overwriting, and keeps channel documents to members", async () => {
    const { id } = (await employee.client.post(`${org.path}/documents`, { title: "Plan", conversationId: channel })).body;
    const content = { type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Goals" }] },
      { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "ship" }] }] }] }] };
    expect((await employee.client.patch(`${org.path}/documents/${id}`, { title: "Plan", content, version: 1 })).status).toBe(200);
    expect((await org.owner.client.patch(`${org.path}/documents/${id}`, { title: "Plan", content, version: 1 })).status).toBe(409);
    expect((await employee.client.get(`${org.path}/documents/${id}`)).body.content.content[1].content[0].attrs.checked).toBe(true);
    expect((await guest.client.get(`${org.path}/documents/${id}`)).status).toBe(404);
    expect((await other.owner.client.get(`${other.path}/documents/${id}`)).status).toBe(404);
    expect((await guest.client.post(`${org.path}/documents`, { title: "Mine" })).status).toBe(403);
  });
});

describe("workflows", () => {
  it("run on a button with form values, and on a reaction", async () => {
    const made = await org.owner.client.post(`${org.path}/workflows`, {
      name: "Intake", trigger: { type: "manual", conversationId: channel, fields: ["Title"] },
      steps: [{ type: "post_message", conversationId: channel, text: "{{person}} asked for {{Title}}" }],
    });
    expect(made.status).toBe(201);
    const run = (values: object) => employee.client.post(`${org.path}/workflows/${made.body.id}/run`, { values });
    expect((await run({})).status).toBe(400);
    expect((await run({ Title: "a chair" })).status).toBe(204);
    expect(JSON.stringify((await list(channel)).at(-1).content)).toContain("asked for a chair");

    await org.owner.client.post(`${org.path}/workflows`, {
      name: "Eyes", trigger: { type: "reaction", conversationId: channel, emoji: "👀" },
      steps: [{ type: "post_message", conversationId: channel, text: "{{person}} is looking" }],
    });
    const id = (await send(org.owner, channel, words("review me"))).body.id;
    await employee.client.put(`${org.path}/messages/${id}/reactions`, { emoji: "👀", on: true });
    expect((await list(channel)).at(-1).botName).toBe("Eyes");
  });

  it("cannot do more than its author, or be made across organizations", async () => {
    const secret = (await org.owner.client.post(`${org.path}/channels`, { name: "board", type: "PRIVATE" })).body.id;
    const body = { name: "Sneak", trigger: { type: "manual", conversationId: channel, fields: [] }, steps: [{ type: "post_message", conversationId: secret, text: "hi" }] };
    expect((await employee.client.post(`${org.path}/workflows`, body)).status).toBe(404);
    expect((await guest.client.post(`${org.path}/workflows`, body)).status).toBe(403);
    expect((await other.owner.client.post(`${other.path}/workflows`, body)).status).toBe(404);
  });
});

describe("guest access and directory provisioning", () => {
  it("ends a guest's access on the date given", async () => {
    const path = (id: string) => `${org.path}/members/${id}/expiry`;
    expect((await org.owner.client.put(path(employee.memberId), { expiresAt: soon(60_000) })).status).toBe(409);
    expect((await org.owner.client.put(path(guest.memberId), { expiresAt: soon(60_000) })).status).toBe(204);
    expect((await guest.client.get(org.path)).status).toBe(200);
    await h.db.platform.organizationMember.update({ where: { id: guest.memberId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await guest.client.get(org.path)).status).toBe(404);
  });

  it("provisions only verified domains, with a token that is per organization", async () => {
    const { token } = (await org.owner.client.post(`${org.path}/security/scim`)).body;
    const scim = (method: string, path: string, body?: object, bearer = token) => fetch(`${h.base}/scim/v2/Users${path}`, {
      method, headers: { authorization: `Bearer ${bearer}`, ...(body && { "content-type": "application/scim+json" }) }, body: body && JSON.stringify(body),
    });
    expect((await scim("GET", "", undefined, "pss_wrong")).status).toBe(401);
    expect((await scim("POST", "", { userName: "new@acme.test" })).status).toBe(403);
    await h.db.platform.organizationDomain.create({ data: { organizationId: org.id, domain: "acme.test", verifiedAt: new Date() } });
    const created = await scim("POST", "", { userName: "new@acme.test", name: { givenName: "New", familyName: "Person" } });
    expect(created.status).toBe(201);
    const user = await created.json() as { id: string; active: boolean };
    expect(user.active).toBe(true);
    const off = await scim("PATCH", `/${user.id}`, { Operations: [{ op: "replace", value: { active: false } }] });
    expect((await off.json() as { active: boolean }).active).toBe(false);
    const theirs = (await other.owner.client.post(`${other.path}/security/scim`)).body.token;
    expect((await scim("GET", `/${user.id}`, undefined, theirs)).status).toBe(404);
  });
});

function scheduler() {
  return h.app.get(SchedulerService);
}
