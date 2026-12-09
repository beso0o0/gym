---
paths:
  - "app/**/route.ts"
---

# Route handler rules

- Same order as server actions: session check → role check → Zod parse → scoped data access.
- Parse with Zod: `await params` (a Promise in Next 16), search params, body, and any header/cookie used in logic.
- Status codes: 401 no session, 403 wrong role, 404 not found or not owned.
- Authenticated responses set `Cache-Control: no-store`.
- Webhooks verify the signature before parsing the body.
