import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations(path.join(root, "migrations"));
      return {
        wrangler: { configPath: path.join(root, "wrangler.test.toml") },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            ADMIN_BOOTSTRAP_TOKEN: "test-only-bootstrap-token-32-characters-minimum",
          },
        },
      };
    }),
  ],
  test: {
    include: ["tests/**/*.worker.test.js"],
    fileParallelism: false,
  },
});
