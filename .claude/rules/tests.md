---
paths:
  - "**/*.test.ts"
  - "tests/**"
  - "vitest.config.*"
---

# Test rules

- Vitest against `TEST_DATABASE_URL`. Setup refuses to run if it equals `DATABASE_URL`.
- Run migrations before the suite. Truncate tables between tests.
- DB test files run sequentially (`fileParallelism: false` or a single fork) because they share one test database.
- Every authorization test covers both a forbidden role and another user's ID.
- Concurrency tests fire calls in parallel with `Promise.all` and assert exactly one effect.
- Authorization and IDOR tests use the real database, never mocks. No snapshot tests.
