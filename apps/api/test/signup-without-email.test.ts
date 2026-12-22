import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "./client.js";
import { PASSWORD, startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
let open: string;

beforeAll(async () => {
  h = await startHarness();
  open = await h.start({ REQUIRE_EMAIL_VERIFICATION: "false" });
}, 120_000);
afterAll(() => h?.stop());

const register = (url: string, email: string) => new Client(url).post("/auth/register", { fullName: "Tess Ter", email, password: PASSWORD });
const login = (url: string, email: string, password = PASSWORD) => new Client(url).post("/auth/login", { email, password });

describe("sign-up with email confirmation off", () => {
  it("lets a new person sign in at once, without sending mail", async () => {
    const res = await register(open, "new@example.test");
    expect(res.body.status).toBe("sign_in");
    expect((await login(open, "new@example.test")).status).toBe(204);
    expect(h.mails.filter((m) => m.to === "new@example.test")).toHaveLength(0);
  });

  it("lets in an account left unconfirmed from before, only with its password", async () => {
    expect((await register(h.base, "old@example.test")).body.status).toBe("check_email");
    expect((await login(h.base, "old@example.test")).status).toBe(403);
    expect((await login(open, "old@example.test", "not the password")).status).toBe(401);
    expect((await login(open, "old@example.test")).status).toBe(204);
  });

  it("is required unless switched off", async () => {
    await register(h.base, "strict@example.test");
    expect((await login(h.base, "strict@example.test")).status).toBe(403);
  });
});
