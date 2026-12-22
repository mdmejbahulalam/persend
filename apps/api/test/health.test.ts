import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHarness } from "./harness.js";

let h: Awaited<ReturnType<typeof startHarness>>;
beforeAll(async () => { h = await startHarness(); }, 180_000);
afterAll(async () => { await h?.stop(); });

describe("API foundation", () => {
  it("reports ready with a reachable database", async () => {
    const res = await fetch(`${h.base}/health/ready`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", checks: { database: "up", redis: "not_configured" } });
  });

  it("returns 503 when a configured dependency is down", async () => {
    const url = await h.start({ REDIS_URL: "redis://localhost:1" });
    const res = await fetch(`${url}/health/ready`);
    expect(res.status).toBe(503);
    expect((await res.json()).error.details.redis).toBe("down");
  }, 20_000);

  it("uses one error shape with a request id and security headers", async () => {
    const res = await fetch(`${h.base}/nope`);
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.error.code).toBe("NOT_FOUND");
    expect(body.error.requestId).toBe(res.headers.get("x-request-id"));
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-powered-by")).toBeNull();
  });
});
