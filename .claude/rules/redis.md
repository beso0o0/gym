---
paths:
  - "lib/redis/**"
  - "**/*redis*.ts"
---

# Redis rules

- One client, marked `import "server-only"`, URL from the validated env.
- Keys use `gym:<feature>:<id>`. Every key has a TTL.
- Redis is only for cache, rate limits, and locks. Never the source of truth for authorization or billing.
- Never store secrets or raw session tokens in Redis.
- Locks and idempotency use `SET key value NX PX <ttl>`, never GET-then-SET.
