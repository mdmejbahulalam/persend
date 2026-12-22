// Throwaway database + API + web for end-to-end tests. Ports differ from development.
import { spawn, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = await mkdtemp(join(tmpdir(), "persend-e2e-"));
const pg = new EmbeddedPostgres({ databaseDir: join(dir, "db"), port: 5499, user: "persend", password: "persend", persistent: false,
  initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {} });
await pg.initialise();
await pg.start();
await pg.createDatabase("e2e");

const binary = join(root, `.data/livekit/livekit-server${process.platform === "win32" ? ".exe" : ""}`);
const video = existsSync(binary);
const env = {
  ...process.env,
  DATABASE_URL: "postgresql://persend:persend@localhost:5499/e2e",
  JWT_SECRET: "e2e-only-secret-not-used-anywhere-else",
  WEB_ORIGIN: "http://localhost:3200", API_PORT: "4200", API_INTERNAL_URL: "http://localhost:4200",
  RATE_LIMIT_DISABLED: "true",
  // Its own video server, when the binary is there (see LOCAL_SETUP); otherwise meetings are off.
  LIVEKIT_URL: video ? "ws://localhost:7980" : "", LIVEKIT_API_KEY: video ? "e2ekey" : "", LIVEKIT_API_SECRET: video ? "e2e-only-video-secret-not-used-elsewhere" : "", NEXT_DIST_DIR: ".next-e2e", UPLOAD_DIR: join(dir, "uploads"), REDIS_URL: "", SMTP_URL: "",
};
execSync("npm run db:deploy", { cwd: root, env, stdio: "pipe" });

const api = spawn(process.execPath, [join(root, "apps/api/dist/main.js")], { env: { ...env, NODE_ENV: "test" }, stdio: "inherit" });
const livekit = video && spawn(binary, ["--bind", "127.0.0.1", "--node-ip", "127.0.0.1",
  "--config-body", "port: 7980\nrtc:\n  tcp_port: 7981\n  udp_port: 7982\n  use_external_ip: false\n"],
  { env: { ...env, LIVEKIT_KEYS: "e2ekey: e2e-only-video-secret-not-used-elsewhere" }, stdio: "ignore" });
const next = join(root, "node_modules/next/dist/bin/next");
const webDir = join(root, "apps/web");
// The API address is baked into the rewrite at build time.
execSync(`"${process.execPath}" "${next}" build`, { cwd: webDir, env, stdio: "pipe" });
const web = spawn(process.execPath, [next, "start", "-p", "3200"], { cwd: webDir, env, stdio: "inherit" });

const stop = async () => {
  api.kill();
  web.kill();
  if (livekit) livekit.kill();
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
