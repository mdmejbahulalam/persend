// Creates .env from .env.example with random secrets. Existing values are kept.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const file = new URL("../.env", import.meta.url);
let env = readFileSync(existsSync(file) ? file : new URL("../.env.example", import.meta.url), "utf8");

/** Sets a variable that is missing or empty. */
function ensure(name, value) {
  if (new RegExp(`^${name}=.+`, "m").test(env)) return;
  const line = `${name}=${value}`;
  const empty = new RegExp(`^${name}=[ \\t]*$`, "m");
  env = empty.test(env) ? env.replace(empty, () => line) : `${env.trimEnd()}\n${line}\n`;
}

ensure("JWT_SECRET", randomBytes(48).toString("base64url"));
// Local video server keys; meetings stay off without them.
ensure("LIVEKIT_URL", "ws://localhost:7880");
ensure("LIVEKIT_API_KEY", `dev${randomBytes(6).toString("hex")}`);
ensure("LIVEKIT_API_SECRET", randomBytes(48).toString("base64url"));

writeFileSync(file, env);
console.log(".env is ready");
