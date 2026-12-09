import "./lib/load-dotenv"; // must stay first: populates process.env before lib/env parses it
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { parseTestEnv } from "./lib/env";

// Refuses to start unless TEST_DATABASE_URL is set and differs from DATABASE_URL.
const testEnv = parseTestEnv();
const fromRoot = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: fromRoot("./") },
      { find: /^server-only$/, replacement: fromRoot("./tests/support/empty.ts") },
      { find: /^next\/headers$/, replacement: fromRoot("./tests/support/next-headers.ts") },
    ],
  },
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
    // DB test files share one test database, so files run one at a time.
    fileParallelism: false,
    globalSetup: ["./tests/global-setup.ts"],
    setupFiles: ["./tests/setup.ts"],
    // App code reads DATABASE_URL; inside tests it points at the test database.
    env: { DATABASE_URL: testEnv.TEST_DATABASE_URL },
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
