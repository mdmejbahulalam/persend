import { parseServerEnv } from "@persend/shared";
import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PaymentProvider, type ProviderSubscription, stripePayments } from "../src/providers/payments.js";
import { startHarness } from "./harness.js";

const SECRET = "whsec_test_secret";
const env = { DATABASE_URL: "postgresql://x@localhost/x", JWT_SECRET: "j".repeat(40), STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: SECRET };
// Signature checking is the real library's; only the calls that would leave the machine are replaced.
const real = stripePayments(parseServerEnv(env))!;
const subscriptions = new Map<string, ProviderSubscription>();
const calls: unknown[][] = [];
const provider: PaymentProvider = {
  name: "stripe",
  parseWebhook: (body, signature) => real.parseWebhook(body, signature),
  checkout: async (input) => (calls.push(["checkout", input]), "https://pay.test/session"),
  portal: async () => "https://pay.test/portal",
  changePrice: async (...args) => void calls.push(["change", ...args]),
  setCancelAtPeriodEnd: async (...args) => void calls.push(["cancel", ...args]),
  subscription: async (id) => {
    const found = subscriptions.get(id);
    if (!found) throw new Error("no such subscription");
    return found;
  },
};

let h: Awaited<ReturnType<typeof startHarness>>;
let acme: Awaited<ReturnType<typeof h.organization>>;
let other: Awaited<ReturnType<typeof h.organization>>;
let staff: Awaited<ReturnType<typeof h.person>>;
let ana: Awaited<ReturnType<typeof acme.join>>;

const billing = async () => (await acme.owner.client.get(`${acme.path}/billing`)).body;
const freePlan = {
  name: "Free", priceMonthlyCents: null, priceYearlyCents: null, currency: "usd", stripePriceMonthlyId: null, stripePriceYearlyId: null,
  trialDays: 0, isPublic: true, limits: { members: null, storageGb: null, projects: null }, features: { meetings: true },
};
const setPlan = async (key: string, changes: object) => {
  const res = await staff.client.patch(`/platform/plans/${key}`, { ...freePlan, name: key, ...changes });
  expect(res.status).toBe(204);
};

async function notify(id: string, type: string, object: object, secret = SECRET) {
  const payload = JSON.stringify({ id, object: "event", type, data: { object } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  return (await fetch(`${h.base}/webhooks/stripe`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": signature }, body: payload })).status;
}
const invoice = (status: string, paid: number) => ({
  id: "in_1", object: "invoice", number: "TT-1", status, amount_due: 1500, amount_paid: paid, currency: "usd", attempt_count: 1,
  hosted_invoice_url: "https://pay.test/in_1", status_transitions: { finalized_at: 1_800_000_000 }, due_date: null,
  parent: { subscription_details: { subscription: "sub_1" } },
});

beforeAll(async () => {
  h = await startHarness({ payments: provider, meetings: null });
  acme = await h.organization("acme");
  other = await h.organization("other");
  ana = await acme.join("ana", "admin");
  staff = await h.person("staff");
  await h.db.platform.user.update({ where: { email: staff.email }, data: { isPlatformAdmin: true } });
}, 120_000);
afterAll(() => h?.stop());

describe("plans and limits", () => {
  it("start without prices or limits", async () => {
    const plans = (await acme.owner.client.get("/plans")).body;
    expect(plans.map((p: any) => p.key)).toEqual(["free", "starter", "business", "enterprise"]);
    expect(plans[0]).toMatchObject({ priceMonthlyCents: null, limits: { members: null } });
    expect(await billing()).toMatchObject({ plan: { key: "free" }, subscription: null, paymentsAvailable: true });
  });

  it("are enforced once set", async () => {
    await setPlan("free", { limits: { members: 2, storageGb: 0, projects: 1 }, features: { meetings: false } });
    const invite = await acme.owner.client.post(`${acme.path}/invitations`, { emails: ["x@example.test"], roleId: acme.role("employee") });
    expect(invite).toMatchObject({ status: 402, body: { error: { code: "PLAN_LIMIT" } } });
    const form = new FormData();
    form.append("file", new Blob(["a"]), "a.txt");
    expect((await acme.owner.client.request("POST", `${acme.path}/files`, form)).status).toBe(402);
    expect((await acme.owner.client.post(`${acme.path}/projects`, { name: "One", createChannel: false })).status).toBe(201);
    expect((await acme.owner.client.post(`${acme.path}/projects`, { name: "Two", createChannel: false })).status).toBe(402);
    await setPlan("free", {});
    expect((await acme.owner.client.post(`${acme.path}/invitations`, { emails: ["x@example.test"], roleId: acme.role("employee") })).status).toBe(201);
  });

  it("are billing managed by those allowed to", async () => {
    expect((await ana.client.get(`${acme.path}/billing`)).status).toBe(403);
    expect((await other.owner.client.get(`${acme.path}/billing`)).status).toBe(404);
  });
});

describe("payments", () => {
  it("cannot buy a plan with no price", async () => {
    expect((await acme.owner.client.post(`${acme.path}/billing/checkout`, { planKey: "starter", interval: "month" })).status).toBe(400);
  });

  it("change nothing until a signed notice arrives", async () => {
    await setPlan("starter", { priceMonthlyCents: 1500, stripePriceMonthlyId: "price_starter", trialDays: 14 });
    const res = await acme.owner.client.post(`${acme.path}/billing/checkout`, { planKey: "starter", interval: "month" });
    expect(res.body).toEqual({ url: "https://pay.test/session" });
    expect(calls.at(-1)![1]).toMatchObject({ organizationId: acme.id, priceId: "price_starter", trialDays: 14 });
    expect((await billing()).plan.key).toBe("free");

    subscriptions.set("sub_1", {
      id: "sub_1", customerId: "cus_1", priceId: "price_starter", organizationId: acme.id, status: "ACTIVE", interval: "month",
      periodStart: new Date(), periodEnd: new Date(Date.now() + 86_400_000), trialEndsAt: null, cancelAtPeriodEnd: false,
    });
    expect(await notify("evt_forged", "checkout.session.completed", { subscription: "sub_1" }, "whsec_wrong")).toBe(400);
    expect((await billing()).plan.key).toBe("free");
    expect(await notify("evt_1", "checkout.session.completed", { subscription: "sub_1" })).toBe(200);
    expect(await billing()).toMatchObject({ plan: { key: "starter" }, subscription: { status: "ACTIVE", managedByProvider: true } });
  });

  it("record invoices once, however often and in whatever order notices come", async () => {
    expect(await notify("evt_2", "invoice.paid", invoice("paid", 1500))).toBe(200);
    expect(await notify("evt_2", "invoice.paid", invoice("paid", 1500))).toBe(200);
    expect(await notify("evt_3", "invoice.finalized", invoice("open", 0))).toBe(200);
    expect((await billing()).invoices).toEqual([expect.objectContaining({ number: "TT-1", status: "PAID", amountPaidCents: 1500 })]);
    expect(await h.db.platform.payment.count()).toBe(1);
  });

  it("ask the provider to change or cancel, and follow what it then reports", async () => {
    expect((await acme.owner.client.post(`${acme.path}/billing/checkout`, { planKey: "starter", interval: "month" })).status).toBe(409);
    expect((await acme.owner.client.post(`${acme.path}/billing/cancel`)).status).toBe(202);
    expect(calls.at(-1)).toEqual(["cancel", "sub_1", true]);
    expect((await staff.client.put(`/platform/organizations/${acme.id}/plan`, { planKey: "enterprise" })).status).toBe(409);
    subscriptions.get("sub_1")!.status = "CANCELED";
    expect(await notify("evt_4", "customer.subscription.deleted", { id: "sub_1" })).toBe(200);
    expect(await billing()).toMatchObject({ plan: { key: "free" }, subscription: { status: "CANCELED" } });
  });

  it("retry a notice that failed", async () => {
    expect(await notify("evt_5", "customer.subscription.updated", { id: "sub_missing" })).toBe(500);
    subscriptions.set("sub_missing", { ...subscriptions.get("sub_1")!, id: "sub_missing", organizationId: other.id, status: "ACTIVE" });
    expect(await notify("evt_5", "customer.subscription.updated", { id: "sub_missing" })).toBe(200);
    expect((await other.owner.client.get(`${other.path}/billing`)).body.plan.key).toBe("starter");
  });

  it("refuse live keys outside production", () => {
    expect(() => parseServerEnv({ ...env, STRIPE_SECRET_KEY: "sk_live_x" })).toThrow(/test-mode/);
  });
});

describe("platform administration", () => {
  it("is hidden from everyone else, organization owners included", async () => {
    for (const path of ["/platform/overview", "/platform/organizations", "/platform/users", "/platform/system"]) {
      expect((await acme.owner.client.get(path)).status).toBe(404);
    }
    expect((await acme.owner.client.patch("/platform/plans/free", freePlan)).status).toBe(404);
    expect((await acme.owner.client.get("/me")).body.user.isPlatformAdmin).toBe(false);
  });

  it("shows counts, assigns plans and suspends organizations", async () => {
    expect((await staff.client.get("/platform/overview")).body).toMatchObject({ organizations: { total: 2, active: 2 } });
    expect((await staff.client.put(`/platform/organizations/${acme.id}/plan`, { planKey: "enterprise" })).status).toBe(204);
    expect((await billing()).plan.key).toBe("enterprise");
    expect((await staff.client.put(`/platform/organizations/${acme.id}/status`, { status: "SUSPENDED" })).status).toBe(204);
    expect((await ana.client.get(acme.path)).status).toBe(404);
    await staff.client.put(`/platform/organizations/${acme.id}/status`, { status: "ACTIVE" });
    expect((await ana.client.get(acme.path)).status).toBe(200);
  });

  it("suspends a person, ending their sessions", async () => {
    const users = (await staff.client.get("/platform/users?search=ana")).body;
    expect((await staff.client.put(`/platform/users/${users[0].id}/status`, { status: "SUSPENDED" })).status).toBe(204);
    expect((await ana.client.get("/me")).status).toBe(401);
  });

  it("answers support requests raised by an organization, kept from other organizations", async () => {
    await acme.owner.client.post(`${acme.path}/support`, { subject: "Invoice question", body: "Where do I find it?" });
    expect((await other.owner.client.get(`${other.path}/support`)).body).toEqual([]);
    const [ticket] = (await staff.client.get("/platform/support")).body;
    expect(ticket).toMatchObject({ organization: "acme Ltd", status: "OPEN" });
    expect((await staff.client.put(`/platform/support/${ticket.id}`, { status: "RESOLVED" })).status).toBe(204);
    expect((await acme.owner.client.get(`${acme.path}/support`)).body[0].status).toBe("RESOLVED");
  });

  it("can close sign-ups to everyone without an invitation", async () => {
    await staff.client.put("/platform/settings", { registrationOpen: false });
    const register = (email: string) => staff.client.post("/auth/register", { fullName: "New Person", email, password: "correct horse battery" });
    expect((await register("stranger@example.test")).status).toBe(403);
    expect((await register("x@example.test")).status).toBe(202);
    await staff.client.put("/platform/settings", { registrationOpen: true });
    expect((await staff.client.get("/platform/system")).body.audit.map((a: any) => a.action)).toContain("platform.settings_updated");
  });
});
