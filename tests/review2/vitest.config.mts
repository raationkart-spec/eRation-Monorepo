import { defineConfig } from "vitest/config";
import path from "path";
export default defineConfig({
  test: { environment: "node", globals: true, fileParallelism: false, include: ["tests/review2/**/*.test.ts"] },
  resolve: { alias: { "@": path.resolve(__dirname, "../../") } },
});
