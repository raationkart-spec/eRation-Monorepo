import { defineConfig } from "vitest/config";
import { fileURLToPath } from "url";
import path from "path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Run: npx vitest run -c tests/review2/vitest.review2.config.mts
export default defineConfig({
  root,
  test: {
    environment: "node",
    globals: true,
    fileParallelism: false,
    include: ["tests/review2/**/*.test.ts"],
  },
  resolve: { alias: { "@": root } },
});
