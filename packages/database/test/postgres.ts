// Starts a throwaway PostgreSQL with all migrations applied.
import { execSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

export async function startTestPostgres() {
  const databaseDir = await mkdtemp(join(tmpdir(), "persend-pg-"));
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir, port, user: "persend", password: "persend", persistent: false,
    initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("test");
  const url = `postgresql://persend:persend@localhost:${port}/test`;
  execSync("npx prisma migrate deploy", {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  return {
    url,
    async stop() {
      await pg.stop().catch(() => {});
      // Windows releases PostgreSQL's files a moment after it exits.
      await rm(databaseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
    },
  };
}
