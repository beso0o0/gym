---
paths:
  - "lib/env.ts"
  - ".env.example"
  - "next.config.ts"
  - "docker-compose.yml"
---

# Environment rules

- Read env only through the Zod schema in `lib/env.ts`, parsed at import so startup fails fast. No `process.env` anywhere else.
- `.env.example` holds variable names with placeholder values only.
- Never use `NEXT_PUBLIC_` for secrets.
- Compose ports bind to `127.0.0.1` (Postgres 5433, Redis 6381). Credentials come from the env file, not hardcoded.
