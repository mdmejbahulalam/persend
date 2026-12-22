import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // SWC emits the decorator metadata NestJS needs.
  plugins: [swc.vite({ module: { type: "es6" } })],
  oxc: false,
  // Each file starts its own PostgreSQL; more than two at once exhausts an 8 GB machine.
  test: { maxWorkers: 2 },
});
