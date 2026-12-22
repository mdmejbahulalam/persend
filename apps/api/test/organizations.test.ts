import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "./client.js";
import { startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
let acme: Awaited<ReturnType<typeof h.organization>>;
let globex: typeof acme;

beforeAll(async () => {
  h = await startHarness();
  acme = await h.organization("acme");
  globex = await h.organization("globex");
}, 180_000);
afterAll(async () => { await h?.stop(); });

const png = () => {
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], { type: "image/png" }), "logo.png");
  return form;
};

describe("workspace", () => {
  it("creates seven roles with the creator as owner", async () => {
    const org = (await acme.owner.client.get(acme.path)).body;
    expect(org.membership.roles).toEqual(["owner"]);
    expect(org.membership.permissions).toContain("organization.delete");
    expect((await acme.owner.client.get(`${acme.path}/roles`)).body).toHaveLength(7);
    expect((await acme.owner.client.get("/me")).body.organizations).toHaveLength(1);
  });

  it("refuses a taken slug", async () => {
    const res = await globex.owner.client.post("/organizations", { name: "Copy", slug: "acme-ltd" });
    expect(res.body.error.code).toBe("SLUG_TAKEN");
    expect((await globex.owner.client.patch(globex.path, { slug: "acme-ltd" })).status).toBe(409);
  });

  it("accepts real images only", async () => {
    const fake = new FormData();
    fake.set("file", new Blob(["<svg onload=alert(1)>"], { type: "image/png" }), "x.png");
    expect((await acme.owner.client.put(`${acme.path}/logo`, fake)).body.error.code).toBe("UNSUPPORTED_IMAGE");
    const big = new FormData();
    big.set("file", new Blob([new Uint8Array(2 * 1024 * 1024)]), "big.png");
    expect((await acme.owner.client.put(`${acme.path}/logo`, big)).status).toBe(413);
    expect((await acme.owner.client.put(`${acme.path}/logo`, png())).status).toBe(204);
    expect((await acme.owner.client.get(`${acme.path}/logo`)).headers.get("content-type")).toBe("image/png");
  });
});

describe("tenant isolation over HTTP", () => {
  const id = "01890f3e-7b8a-7cc0-8000-000000000000";
  const routes: [string, string, unknown?][] = [
    ["GET", ""], ["PATCH", "", { name: "Owned" }], ["DELETE", "", { confirmSlug: "acme-ltd" }],
    ["GET", "/logo"], ["PUT", "/logo"],
    ["GET", "/members"], ["GET", `/members/${id}/avatar`], ["PATCH", `/members/${id}`, {}],
    ["PUT", `/members/${id}/status`, { status: "REMOVED" }], ["PUT", `/members/${id}/roles`, { roleIds: [id] }],
    ["GET", "/roles"], ["POST", "/roles", { name: "Spy", permissions: [] }], ["PATCH", `/roles/${id}`, { name: "Spy", permissions: [] }], ["DELETE", `/roles/${id}`],
    ["GET", "/departments"], ["POST", "/departments", { name: "Spy" }], ["PATCH", `/departments/${id}`, { name: "Spy" }], ["DELETE", `/departments/${id}`],
    ["GET", "/invitations"], ["POST", "/invitations", { emails: ["a@b.co"], roleId: id }], ["DELETE", `/invitations/${id}`],
  ];

  it.each(routes)("outsider gets 404 for %s %s", async (method, suffix, body) => {
    const res = await globex.owner.client.request(method, acme.path + suffix, body);
    expect(res.status).toBe(404);
  });

  it("anonymous callers get 401", async () => {
    expect((await new Client(h.base).get(`${acme.path}/members`)).status).toBe(401);
  });

  it("cannot reach another tenant's rows through its own URL", async () => {
    const dept = (await acme.owner.client.post(`${acme.path}/departments`, { name: "Secret" })).body.id;
    const own = globex.owner.client;
    expect((await own.patch(`${globex.path}/departments/${dept}`, { name: "Owned" })).status).toBe(404);
    expect((await own.delete(`${globex.path}/departments/${dept}`)).status).toBe(404);
    expect((await own.patch(`${globex.path}/members/${acme.owner.memberId}`, { jobTitle: "Owned" })).status).toBe(404);
    expect((await own.patch(`${globex.path}/members/${globex.owner.memberId}`, { departmentId: dept })).status).toBe(404);
    expect((await own.post(`${globex.path}/invitations`, { emails: ["x@example.test"], roleId: acme.role("owner") })).status).toBe(404);
    expect((await own.put(`${globex.path}/members/${globex.owner.memberId}/roles`, { roleIds: [acme.role("admin")] })).status).toBe(404);
  });
});

describe("invitations", () => {
  it("works only for the invited address, once", async () => {
    const invited = await h.person("invitee");
    const other = await h.person("interloper");
    const res = await acme.owner.client.post(`${acme.path}/invitations`, { emails: [invited.email, acme.owner.email], roleId: acme.role("employee") });
    expect(res.body.skipped).toEqual([acme.owner.email]);
    const token = h.tokenFor(invited.email, "/invite/");

    expect((await new Client(h.base).post("/invitations/lookup", { token })).body.organization).toBe("acme Ltd");
    expect((await other.client.post("/invitations/accept", { token })).body.error.code).toBe("WRONG_ACCOUNT");
    expect((await invited.client.post("/invitations/accept", { token })).status).toBe(200);
    expect((await invited.client.post("/invitations/accept", { token })).status).toBe(404);
    expect((await invited.client.get(acme.path)).body.membership.roles).toEqual(["employee"]);
  });

  it("can be withdrawn", async () => {
    const person = await h.person("withdrawn");
    await acme.owner.client.post(`${acme.path}/invitations`, { emails: [person.email], roleId: acme.role("employee") });
    const [pending] = (await acme.owner.client.get(`${acme.path}/invitations`)).body;
    await acme.owner.client.delete(`${acme.path}/invitations/${pending.id}`);
    expect((await person.client.post("/invitations/accept", { token: h.tokenFor(person.email, "/invite/") })).status).toBe(404);
  });
});

describe("roles", () => {
  it("limits employees to their own profile", async () => {
    const e = await acme.join("emp", "employee");
    expect((await e.client.patch(acme.path, { name: "Mine" })).status).toBe(403);
    expect((await e.client.get(`${acme.path}/invitations`)).status).toBe(403);
    expect((await e.client.post(`${acme.path}/departments`, { name: "Mine" })).status).toBe(403);
    expect((await e.client.patch(`${acme.path}/members/${e.memberId}`, { jobTitle: "Engineer" })).status).toBe(204);
    expect((await e.client.patch(`${acme.path}/members/${e.memberId}`, { employeeId: "1" })).status).toBe(403);
    expect((await e.client.patch(`${acme.path}/members/${acme.owner.memberId}`, { jobTitle: "Intern" })).status).toBe(403);
    const list = (await e.client.get(`${acme.path}/members?q=engineer`)).body;
    expect(list.data.map((m: { id: string }) => m.id)).toEqual([e.memberId]);
  });

  it("stops an admin from escalating or touching the owner", async () => {
    const admin = await acme.join("adm", "admin");
    const c = admin.client;
    expect((await c.put(`${acme.path}/members/${admin.memberId}/roles`, { roleIds: [acme.role("owner")] })).status).toBe(403);
    expect((await c.post(`${acme.path}/invitations`, { emails: ["pal@example.test"], roleId: acme.role("owner") })).status).toBe(403);
    expect((await c.post(`${acme.path}/roles`, { name: "Sneaky", permissions: ["billing.manage"] })).status).toBe(403);
    expect((await c.put(`${acme.path}/members/${acme.owner.memberId}/status`, { status: "SUSPENDED" })).status).toBe(403);
    expect((await c.put(`${acme.path}/members/${acme.owner.memberId}/roles`, { roleIds: [acme.role("guest")] })).status).toBe(403);
    expect((await c.patch(`${acme.path}/roles/${acme.role("owner")}`, { name: "x2", permissions: [] })).status).toBe(409);
  });

  it("always keeps an owner", async () => {
    const res = await acme.owner.client.put(`${acme.path}/members/${acme.owner.memberId}/roles`, { roleIds: [acme.role("admin")] });
    expect(res.body.error.code).toBe("LAST_OWNER");
    expect((await acme.owner.client.get(acme.path)).body.membership.roles).toEqual(["owner"]);
  });

  it("applies custom role changes immediately and protects roles in use", async () => {
    const e = await acme.join("custom", "employee");
    const { id } = (await acme.owner.client.post(`${acme.path}/roles`, { name: "Inviter", permissions: ["member.invite"] })).body;
    await acme.owner.client.put(`${acme.path}/members/${e.memberId}/roles`, { roleIds: [id] });
    expect((await e.client.get(`${acme.path}/invitations`)).status).toBe(200);
    expect((await acme.owner.client.delete(`${acme.path}/roles/${id}`)).body.error.code).toBe("ROLE_IN_USE");
    await acme.owner.client.patch(`${acme.path}/roles/${id}`, { name: "Inviter", permissions: [] });
    expect((await e.client.get(`${acme.path}/invitations`)).status).toBe(403);
  });

  it("locks out a suspended member, even with a new invitation", async () => {
    const e = await acme.join("suspended", "employee");
    await acme.owner.client.put(`${acme.path}/members/${e.memberId}/status`, { status: "SUSPENDED" });
    expect((await e.client.get(acme.path)).status).toBe(404);
    const res = await acme.owner.client.post(`${acme.path}/invitations`, { emails: [e.email], roleId: acme.role("employee") });
    expect(res.body.skipped).toEqual([e.email]);
  });
});

describe("deletion", () => {
  it("needs the slug typed and hides the workspace", async () => {
    const temp = await h.organization("temp");
    expect((await temp.owner.client.delete(temp.path, { confirmSlug: "nope" })).status).toBe(400);
    expect((await temp.owner.client.delete(temp.path, { confirmSlug: "temp-ltd" })).status).toBe(204);
    expect((await temp.owner.client.get(temp.path)).status).toBe(404);
    expect((await temp.owner.client.get("/me")).body.organizations).toEqual([]);
  });
});

describe("pending invitations", () => {
  it("lists and accepts only the signed-in person's own", async () => {
    const invited = await h.person("pending");
    const other = await h.person("nosy");
    await acme.owner.client.post(`${acme.path}/invitations`, { emails: [invited.email], roleId: acme.role("employee") });
    const [mine] = (await invited.client.get("/me/invitations")).body;
    expect(mine.organization).toBe("acme Ltd");
    expect((await other.client.get("/me/invitations")).body).toEqual([]);
    expect((await other.client.post(`/me/invitations/${mine.id}/accept`)).status).toBe(404);
    expect((await invited.client.post(`/me/invitations/${mine.id}/accept`)).status).toBe(200);
  });
});
