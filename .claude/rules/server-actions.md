---
paths:
  - "app/**/actions.ts"
  - "app/**/actions/**"
  - "lib/actions/**"
---

# Server action rules

- File starts with `"use server"`.
- Fixed order: `requireUser()` / `requireRole()` → Zod `safeParse` of the input → scoped data-access call → revalidate.
- `userId`, `role`, and owner IDs come from the session, never from the input.
- Copy only whitelisted fields into insert/update objects. Never spread parsed or raw input.
- Return `{ ok: true, data } | { ok: false, error }`. Errors never contain SQL, stack traces, or DB error text.
- "Not found" and "not yours" return the same not-found result.
