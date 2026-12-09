---
name: security-audit
description: Use before declaring a feature branch ready, or when asked to audit security. Read-only review of the current branch diff for RBAC, IDOR, input validation, secret exposure, and race conditions. Reports findings; never modifies code.
---

# Security audit (read-only)

## Rules
- Do NOT edit, create, or delete any file. Report only.
- Never print `.env*` values or secrets you find; reference them by file:line only.

## 1. Get the diff
- Base branch: `main`; if it does not exist, use `master`.
- Run `git diff <base>...HEAD --stat`, then `git diff <base>...HEAD`.
- Read full changed files where context is needed (helpers, schemas, callers).

## 2. Check every changed file for
1. **AuthN/AuthZ**: every server action (`"use server"`) and route handler (`route.ts`) starts with a session check + role check via the ONE shared role helper. Flag missing checks, inline ad-hoc role checks, and UI-only gating.
2. **IDOR**: queries scoped by owner/role in the WHERE clause (MEMBER: own; TRAINER: assigned members; ADMIN: all). Flag fetch-then-check patterns and client-supplied IDs used unscoped.
3. **Validation**: all external input (form data, params, search params, bodies) parsed with Zod at the boundary. Flag raw input spread into insert/update (mass assignment) and types not derived from schemas.
4. **Secrets**: no secrets in code, logs, error messages, or client bundles. Flag `NEXT_PUBLIC_` on anything sensitive, server-only modules imported into client components, and env read without Zod validation.
5. **Race conditions**: check-in and payment paths are idempotent/atomic (transaction, unique constraint, row lock, or idempotency key). Flag read-then-write without one.

## 3. Output
A single table, most severe first:

| severity | file:line | issue | fix |
|---|---|---|---|

- Severity: `critical` / `high` / `medium` / `low`.
- `fix` is a short recommendation, not a patch.
- If nothing is found, say so and list what was checked.
- End with the count of findings per severity.
