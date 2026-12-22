import "reflect-metadata";
import { fileURLToPath } from "node:url";
import { parseServerEnv } from "@persend/shared";
import { config } from "dotenv";
import { createApp } from "./app.js";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const env = parseServerEnv(process.env);
const app = await createApp(env);
await app.listen(env.API_PORT);
console.log(`API listening on http://localhost:${env.API_PORT}/api/v1`);
