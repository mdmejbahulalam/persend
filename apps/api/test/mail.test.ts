import { parseServerEnv } from "@persend/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMailer } from "../src/providers/mail.js";

const base = { NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@localhost:5432/d", JWT_SECRET: "x".repeat(32) };

describe("mail over HTTPS", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is enough for production, and production still needs some mail service", () => {
    expect(() => parseServerEnv(base)).toThrow(/SMTP_URL or RESEND_API_KEY/);
    expect(() => parseServerEnv({ ...base, RESEND_API_KEY: "re_test" })).not.toThrow();
  });

  it("sends the message to Resend with the key in the header", () => {
    const fetched = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetched);
    const env = parseServerEnv({ ...base, RESEND_API_KEY: "re_test", MAIL_FROM: "PerSend <hello@example.test>" });
    createMailer(env, "unused").send({ to: "a@example.test", subject: "Hi", text: "Body", replyTo: "b@example.test" });
    const [url, init] = fetched.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.authorization).toBe("Bearer re_test");
    expect(JSON.parse(init.body)).toEqual({ from: "PerSend <hello@example.test>", to: "a@example.test", subject: "Hi", text: "Body", reply_to: "b@example.test" });
  });
});
