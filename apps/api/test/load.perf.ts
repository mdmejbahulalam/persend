// How the busiest reads and writes behave with a large history. Run with: npm run test:perf
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startHarness } from "./harness.js";

const MESSAGES = Number(process.env.PERF_MESSAGES ?? 200_000);
const REQUESTS = 300;
const CONCURRENCY = 20;

let h: Awaited<ReturnType<typeof startHarness>>;
let org: Awaited<ReturnType<typeof h.organization>>;
let general: string;

beforeAll(async () => {
  h = await startHarness({ meetings: null, payments: null });
  org = await h.organization("load");
  general = ((await org.owner.client.get(`${org.path}/channels`)).body as { id: string }[])[0]!.id;
  await h.db.platform.$executeRawUnsafe(`
    INSERT INTO messages (id, organization_id, conversation_id, seq, sender_id, client_message_id, content, plain_text, created_at, updated_at)
    SELECT gen_random_uuid(), '${org.id}', '${general}', n, '${org.owner.memberId}', gen_random_uuid(),
      '{"type":"doc","content":[]}', 'status update ' || n || CASE WHEN n % 1000 = 0 THEN ' quarterly roadmap' ELSE ' nothing special' END,
      now() - (${MESSAGES} - n) * interval '1 second', now()
    FROM generate_series(1, ${MESSAGES}) n`);
  await h.db.platform.$executeRawUnsafe(`UPDATE conversations SET last_seq = ${MESSAGES}, last_message_at = now() WHERE id = '${general}'`);
  await h.db.platform.$executeRawUnsafe("ANALYZE");
});
afterAll(() => h.stop());

async function measure(name: string, budget: number, request: () => Promise<{ status: number }>) {
  const times: number[] = [];
  let left = REQUESTS;
  const started = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (left-- > 0) {
      const at = performance.now();
      const res = await request();
      expect(res.status).toBeLessThan(300);
      times.push(performance.now() - at);
    }
  }));
  times.sort((a, b) => a - b);
  const at = (q: number) => Math.round(times[Math.floor((times.length - 1) * q)]!);
  process.stdout.write(`${name}: p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, ${Math.round(REQUESTS / ((performance.now() - started) / 1000))}/s\n`);
  expect.soft(at(0.95), `${name} p95`).toBeLessThan(budget);
}

it(`stays responsive with ${MESSAGES} messages and ${CONCURRENCY} requests at once`, async () => {
  const c = org.owner.client;
  await measure("open a channel", 1000, () => c.get(`${org.path}/conversations/${general}/messages`));
  await measure("conversation list", 1000, () => c.get(`${org.path}/conversations`));
  await measure("search", 2000, () => c.get(`${org.path}/search?q=quarterly+roadmap`));
  await measure("send a message", 1500, () => c.post(`${org.path}/conversations/${general}/messages`, {
    clientMessageId: randomUUID(), content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "load" }] }] },
  }));
});
