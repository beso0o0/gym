---
paths:
  - "db/**"
  - "drizzle/**"
  - "drizzle.config.ts"
  - "lib/data/**"
---

# Database rules (Drizzle + PostgreSQL)

- Drizzle with the postgres-js driver only. One client in `db/index.ts`, marked `import "server-only"`.
- Derive row types from tables (`typeof table.$inferSelect` / `$inferInsert`). Never hand-write row types.
- Migrations: generate with `pnpm db:generate`. Never edit a committed migration. Never use `drizzle-kit push`.
- Destructive migrations (DROP, column type change, NOT NULL on existing data) → stop and ask first.
- Data-access functions take the session user (id + role) as the first argument and put ownership in the WHERE clause. No unscoped `getById` for owned tables.
- Enforce invariants in the database: foreign keys, unique constraints, CHECK constraints.
- Capacity and double-booking: use a transaction with a unique constraint or `SELECT ... FOR UPDATE`. Never read-then-write.
- Every foreign key and every column used in frequent lookups gets an index; justify any other index.
- Primary keys are `uuid`. Timestamps are `timestamptz`.
