// Local PostgreSQL without Docker. Data persists in <repo>/.data/postgres. Ctrl+C stops it.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

const databaseDir = fileURLToPath(new URL("../../../.data/postgres", import.meta.url));
const pg = new EmbeddedPostgres({
  databaseDir,
  user: "persend",
  password: "persend",
  port: Number(process.env.DEV_DB_PORT ?? 5433),
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  onLog: () => {},
});

const fresh = !existsSync(`${databaseDir}/PG_VERSION`);
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase("persend");
console.log("PostgreSQL ready. Run `npm run db:deploy` once, then keep this window open.");

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    await pg.stop();
    process.exit(0);
  });
}
