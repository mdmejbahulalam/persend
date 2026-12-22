import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "./client.js";
import { startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
let acme: Awaited<ReturnType<typeof h.organization>>;
let other: Awaited<ReturnType<typeof h.organization>>;
let ana: Awaited<ReturnType<typeof acme.join>>;
let ben: Awaited<ReturnType<typeof acme.join>>;
let guest: Awaited<ReturnType<typeof acme.join>>;
let project: string;
let channel: string;

const p = () => `${acme.path}/projects/${project}`;
const task = async (client: Client, body: object) => (await client.post(`${p()}/tasks`, body)).body.id as string;
const tasks = async (client: Client) => (await client.get(`${p()}/tasks`)).body as any[];
const notifications = async (client: Client) => (await client.get(`${acme.path}/notifications`)).body.data as any[];
const upload = async (client: Client) => {
  const form = new FormData();
  form.append("file", new Blob([new TextEncoder().encode("spec")]), "spec.txt");
  return (await client.request("POST", `${acme.path}/files`, form)).body.id as string;
};

beforeAll(async () => {
  h = await startHarness();
  acme = await h.organization("acme");
  other = await h.organization("other");
  ana = await acme.join("ana", "employee");
  ben = await acme.join("ben", "employee");
  guest = await acme.join("gus", "guest");
  project = (await ana.client.post(`${acme.path}/projects`, { name: "Launch Plan", createChannel: false })).body.id;
}, 120_000);
afterAll(() => h?.stop());

describe("projects", () => {
  it("are visible to members and project managers of the organization only", async () => {
    expect((await ana.client.get(p())).body).toMatchObject({ name: "Launch Plan", canManage: true, members: [{ id: ana.memberId, isManager: true }] });
    expect((await ben.client.get(p())).status).toBe(404);
    expect((await ben.client.get(`${p()}/tasks`)).status).toBe(404);
    expect((await ben.client.post(`${p()}/tasks`, { title: "sneak" })).status).toBe(404);
    expect((await ben.client.get(`${acme.path}/projects`)).body).toEqual([]);
    expect((await acme.owner.client.get(p())).status).toBe(200);
    expect((await guest.client.post(`${acme.path}/projects`, { name: "Nope" })).status).toBe(403);
  });

  it("are managed by their managers, who cannot all leave", async () => {
    expect((await ana.client.put(`${p()}/members`, { memberId: ben.memberId })).status).toBe(204);
    expect((await notifications(ben.client))[0]).toMatchObject({ type: "PROJECT_UPDATE", preview: "Launch Plan" });
    expect((await ben.client.patch(p(), { name: "Taken over" })).status).toBe(403);
    expect((await ben.client.put(`${p()}/members`, { memberId: guest.memberId })).status).toBe(403);
    expect((await ana.client.delete(`${p()}/members/${ana.memberId}`)).status).toBe(409);
    expect((await ana.client.patch(p(), { startDate: "2027-02-01", dueDate: "2027-01-01" })).status).toBe(400);
  });

  it("keep their channel's membership in step", async () => {
    const id = (await ana.client.post(`${acme.path}/projects`, { name: "With channel", createChannel: true })).body.id;
    channel = (await ana.client.get(`${acme.path}/projects/${id}`)).body.channelId;
    const url = `${acme.path}/conversations/${channel}`;
    expect((await ana.client.get(url)).body.channel.type).toBe("PROJECT");
    expect((await ben.client.get(url)).status).toBe(404);
    expect((await ana.client.post(`${url}/members`, { memberIds: [ben.memberId] })).status).toBe(409);
    await ana.client.put(`${acme.path}/projects/${id}/members`, { memberId: ben.memberId });
    expect((await ben.client.get(url)).status).toBe(200);
    expect((await ben.client.delete(`${url}/members/${ben.memberId}`)).status).toBe(409);
    await ana.client.delete(`${acme.path}/projects/${id}/members/${ben.memberId}`);
    expect((await ben.client.get(url)).status).toBe(404);
  });
});

describe("tasks", () => {
  let first: string;

  it("can only be assigned within the project, and tell the assignee", async () => {
    expect((await ana.client.post(`${p()}/tasks`, { title: "x", assigneeIds: [guest.memberId] })).status).toBe(400);
    expect(await tasks(ana.client)).toEqual([]);
    first = await task(ana.client, { title: "Write brief", assigneeIds: [ben.memberId], dueDate: "2027-01-15" });
    expect((await notifications(ben.client))[0]).toMatchObject({ type: "TASK_ASSIGNED", preview: "Write brief", title: "ana assigned you a task" });
    expect((await ben.client.get(`${acme.path}/tasks?mine=true`)).body.map((t: any) => t.title)).toEqual(["Write brief"]);
    expect((await ben.client.get(`${acme.path}/search?q=brief`)).body.tasks).toHaveLength(1);
    expect((await guest.client.get(`${acme.path}/search?q=brief`)).body.tasks).toEqual([]);
    expect((await guest.client.get(`${acme.path}/tasks`)).body).toEqual([]);
  });

  it("keeps board order and records history", async () => {
    const second = await task(ana.client, { title: "Design" });
    const third = await task(ana.client, { title: "Build" });
    const column = async (status: string) => (await tasks(ana.client)).filter((t) => t.status === status).map((t) => t.title);
    await ana.client.put(`${acme.path}/tasks/${third}/position`, { status: "TODO", beforeId: first });
    expect(await column("TODO")).toEqual(["Build", "Write brief", "Design"]);
    await ben.client.put(`${acme.path}/tasks/${second}/position`, { status: "COMPLETED" });
    expect(await column("COMPLETED")).toEqual(["Design"]);
    const detail = (await ana.client.get(`${acme.path}/tasks/${second}`)).body;
    expect(detail.activity.map((a: any) => a.action)).toContain("moved this to completed");
    expect((await ana.client.get(p())).body).toMatchObject({ taskCount: 3, doneCount: 1 });
  });

  it("allows one level of subtasks, labels from the same project, and own-comment deletion", async () => {
    const sub = await task(ana.client, { title: "Outline", parentId: first });
    expect((await ana.client.post(`${p()}/tasks`, { title: "deeper", parentId: sub })).status).toBe(400);
    const label = (await ben.client.post(`${p()}/labels`, { name: "Marketing", color: "blue" })).body.id;
    expect((await ana.client.patch(`${acme.path}/tasks/${first}`, { labelIds: [randomUUID()] })).status).toBe(404);
    expect((await ana.client.patch(`${acme.path}/tasks/${first}`, { labelIds: [label] })).status).toBe(204);
    await ana.client.post(`${acme.path}/tasks/${first}/comments`, { text: "Please look" });
    await ben.client.post(`${acme.path}/tasks/${first}/comments`, { text: "Looking" });
    const detail = (await ben.client.get(`${acme.path}/tasks/${first}`)).body;
    expect(detail).toMatchObject({ labels: [{ name: "Marketing" }], subtasks: [{ title: "Outline" }], commentCount: 2, canDelete: false });
    expect((await ben.client.delete(`${acme.path}/tasks/${first}/comments/${detail.comments[0].id}`)).status).toBe(403);
    expect((await ben.client.delete(`${acme.path}/tasks/${first}/comments/${detail.comments[1].id}`)).status).toBe(204);
    expect((await ben.client.delete(`${acme.path}/tasks/${first}`)).status).toBe(403);
    expect((await ana.client.patch(`${acme.path}/tasks/${first}`, { dueDate: "2027-01-10", startDate: null })).status).toBe(204);
    expect((await ana.client.patch(`${acme.path}/tasks/${first}`, { startDate: "2027-03-01" })).status).toBe(400);
  });

  it("shares attached files with the project and withdraws them on leaving", async () => {
    const file = await upload(ana.client);
    const url = `${acme.path}/files/${file}/content`;
    expect((await ben.client.post(`${acme.path}/tasks/${first}/attachments`, { fileId: file })).status).toBe(404);
    expect((await ben.client.get(url)).status).toBe(404);
    expect((await ana.client.post(`${acme.path}/tasks/${first}/attachments`, { fileId: file })).status).toBe(204);
    expect((await ben.client.get(url)).status).toBe(200);
    expect((await guest.client.get(url)).status).toBe(404);
    await ana.client.delete(`${p()}/members/${ben.memberId}`);
    expect((await ben.client.get(url)).status).toBe(404);
    expect((await ben.client.get(`${acme.path}/tasks/${first}`)).status).toBe(404);
    expect((await tasks(ana.client)).find((t) => t.id === first).assignees).toEqual([]);
    expect((await notifications(ben.client)).find((n) => n.type === "TASK_ASSIGNED")).toMatchObject({ preview: null });
    await ana.client.delete(`${acme.path}/tasks/${first}/attachments/${file}`);
    expect((await acme.owner.client.get(url)).status).toBe(404);
  });

  it("is read-only once archived", async () => {
    expect((await ana.client.patch(p(), { archived: true })).status).toBe(204);
    expect((await ana.client.post(`${p()}/tasks`, { title: "late" })).status).toBe(409);
    expect((await ana.client.patch(`${acme.path}/tasks/${first}`, { title: "late" })).status).toBe(409);
    expect((await ana.client.patch(p(), { name: "late" })).status).toBe(409);
    expect((await ana.client.patch(p(), { archived: false })).status).toBe(204);
  });

  it("is invisible to another organization", async () => {
    const outsider = other.owner.client;
    for (const route of [`projects`, `projects/${project}`, `projects/${project}/tasks`, `tasks`, `tasks/${first}`]) {
      expect((await outsider.get(`${acme.path}/${route}`)).status, route).toBe(404);
    }
    expect((await outsider.get(`${other.path}/projects/${project}`)).status).toBe(404);
    expect((await outsider.get(`${other.path}/tasks/${first}`)).status).toBe(404);
    expect((await outsider.patch(`${other.path}/tasks/${first}`, { title: "mine" })).status).toBe(404);
    const theirs = (await outsider.post(`${other.path}/projects`, { name: "Theirs" })).body.id;
    expect((await outsider.put(`${other.path}/projects/${theirs}/members`, { memberId: ana.memberId })).status).toBe(404);
    expect((await outsider.post(`${other.path}/projects/${theirs}/tasks`, { title: "t", parentId: first })).status).toBe(404);
  });
});
