import { fileURLToPath } from "node:url";
import { createDatabase } from "@persend/database";
import { parseServerEnv } from "@persend/shared";
import { Queue, Worker } from "bullmq";
import { config } from "dotenv";
import { purgeExpiredCredentials } from "./maintenance.js";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const env = parseServerEnv(process.env);
if (!env.REDIS_URL) {
  console.error("The worker needs Redis. Set REDIS_URL (see README).");
  process.exit(1);
}

const db = createDatabase(env.DATABASE_URL, { poolSize: 5 });
const connection = { url: env.REDIS_URL, maxRetriesPerRequest: null, family: 0 };

const queue = new Queue("maintenance", { connection });
await queue.upsertJobScheduler("purge-expired-credentials", { pattern: "0 * * * *" });

const worker = new Worker("maintenance", () => purgeExpiredCredentials(db), { connection });
worker.on("failed", (job, error) => console.error(`job ${job?.name} failed: ${error.message}`));
console.log("Worker ready");

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await worker.close();
    await queue.close();
    await db.disconnect();
    process.exit(0);
  });
}
