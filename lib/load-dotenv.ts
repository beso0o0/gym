// Tooling only (drizzle-kit, vitest). Next.js loads .env itself.
// Import this before lib/env. Never overrides variables already set (e.g. in CI).
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
