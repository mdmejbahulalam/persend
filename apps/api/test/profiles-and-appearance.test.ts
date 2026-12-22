import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
let org: Awaited<ReturnType<typeof h.organization>>;
let other: Awaited<ReturnType<typeof h.organization>>;
let employee: Awaited<ReturnType<typeof org.join>>;
let channel: string;

const png = () => {
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], { type: "image/png" }), "p.png");
  return form;
};

beforeAll(async () => {
  h = await startHarness();
  org = await h.organization("paint");
  other = await h.organization("other");
  employee = await org.join("painter", "employee");
  channel = (await org.owner.client.post(`${org.path}/channels`, { name: "design" })).body.id;
  await employee.client.post(`${org.path}/conversations/${channel}/join`);
}, 120_000);
afterAll(() => h?.stop());

describe("profiles", () => {
  it("shows a colleague, and nothing to another organization", async () => {
    const res = await employee.client.get(`${org.path}/members/${org.owner.memberId}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(org.owner.memberId);
    expect((await other.owner.client.get(`${org.path}/members/${org.owner.memberId}`)).status).toBe(404);
    expect((await other.owner.client.get(`${other.path}/members/${org.owner.memberId}`)).status).toBe(404);
  });
});

describe("channel colour and picture", () => {
  const picture = () => `${org.path}/conversations/${channel}/picture`;

  it("are changed by managers only", async () => {
    const path = `${org.path}/conversations/${channel}`;
    expect((await employee.client.patch(path, { color: "teal" })).status).toBe(403);
    expect((await employee.client.put(picture(), png())).status).toBe(403);
    expect((await org.owner.client.patch(path, { color: "#000" })).status).toBe(400);
    expect((await org.owner.client.patch(path, { color: "teal" })).status).toBe(204);
    expect((await org.owner.client.put(picture(), png())).status).toBe(204);
    const seen = (await employee.client.get(path)).body;
    expect(seen.channel.color).toBe("teal");
    expect(seen.picture).toMatch(/\.png$/);
    expect((await employee.client.get(picture())).status).toBe(200);
  });

  it("stay private to the organization, and can be removed", async () => {
    expect((await other.owner.client.get(picture())).status).toBe(404);
    expect((await other.owner.client.get(`${other.path}/conversations/${channel}/picture`)).status).toBe(404);
    expect((await other.owner.client.put(`${other.path}/conversations/${channel}/picture`, png())).status).toBe(404);
    expect((await employee.client.delete(picture())).status).toBe(403);
    expect((await org.owner.client.delete(picture())).status).toBe(204);
    expect((await employee.client.get(picture())).status).toBe(404);
  });
});
