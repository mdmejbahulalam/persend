// Runs the local video server for development, bound to this machine only.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (path) => fileURLToPath(new URL(path, import.meta.url));
process.loadEnvFile(file("../.env"));
const binary = file(`../.data/livekit/livekit-server${process.platform === "win32" ? ".exe" : ""}`);
const { LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = process.env;
if (!existsSync(binary) || !key || !secret) {
  console.error("Need .data/livekit/livekit-server (see LOCAL_SETUP) and LIVEKIT_* in .env (npm run setup:env).");
  process.exit(1);
}
const config = "port: 7880\nrtc:\n  tcp_port: 7881\n  udp_port: 7882\n  use_external_ip: false\n";
const server = spawn(binary, ["--bind", "127.0.0.1", "--node-ip", "127.0.0.1", "--config-body", config], {
  stdio: "inherit", env: { ...process.env, LIVEKIT_KEYS: `${key}: ${secret}` },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill());
server.on("exit", (code) => process.exit(code ?? 0));
