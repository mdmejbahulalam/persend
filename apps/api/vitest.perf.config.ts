import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.js";

export default mergeConfig(base, defineConfig({ test: { include: ["test/**/*.perf.ts"], testTimeout: 600_000, hookTimeout: 600_000 } }));
