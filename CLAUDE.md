@AGENTS.md

# Gym Management System

## Stack
- Next.js 16.5 (App Router, no `src/`), React 19, TypeScript strict, Tailwind 4, pnpm 12, Node 24. Import alias `@/*` is the repo root.
- PostgreSQL 17 via Drizzle ORM, Redis 7 via Docker Compose, Zod. Roles: ADMIN, TRAINER, MEMBER.
- Local services: `docker compose up -d`. Postgres on host port 5433, Redis on 6381 (127.0.0.1 only).
- Next.js 16 differs from training data: read the relevant guide in `node_modules/next/dist/docs/` before writing Next code.

## Conventions
- Roles are uppercase; status enums are lowercase.

## Session start
- Read `docs/handoff.md` if it exists. Continue from its "Next step".
- Run `git status` and `git branch --show-current` before any edit.

## Git
- Work only on `feat/<short-name>` branches. One feature per branch.
- Feature branches start from `develop` and open a PR into `develop`.
- `develop` is the default branch. When CI passes on a push to `develop`, `.github/workflows/promote.yml` opens a PR `develop` → `main` and enables auto-merge (merge commit).
- Never commit to, merge into, or push to `main` or `develop` directly. If on either, create a `feat/*` branch before editing.
- Small commits, conventional messages (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).
- Do not push unless asked.

## Quality gates
- Run `pnpm verify` (lint + typecheck + test). It must pass before a task is "done".
- A missing script is reported as MISSING, never as passed.
- Never claim success without showing the command output.

## Authorization (RBAC)
- Enforce server-side only, via ONE shared role helper (e.g. `requireRole()`). No inline role strings.
- If the helper does not exist yet, ask before creating it.
- Every server action, route handler, and non-public read starts with: session check, then role check.
- Hiding UI is not authorization.

## IDOR
- Never trust client-supplied IDs.
- Scope every query by user and role:
  - MEMBER: own records only.
  - TRAINER: assigned members only.
  - ADMIN: all.
- Put ownership in the WHERE clause or data-access layer. Never fetch first and check after.

## Validation
- Parse ALL external input with Zod at the boundary: forms, route params, search params, bodies, webhooks, headers/cookies used in logic.
- Derive types from schemas (`z.infer`). No hand-written duplicate types.
- Whitelist fields explicitly. Never spread raw input into Drizzle insert/update (no mass assignment of `role`, `memberId`, etc.).

## Secrets
- Never read aloud, log, print, or commit `.env*` values.
- Never expose secrets via `NEXT_PUBLIC_`.
- Validate env with Zod at startup; fail fast. Document variable names (no values) in `.env.example`.

## Tests
- Only high-value tests:
  - authz / IDOR (forbidden role, other user's ID)
  - membership / billing state transitions
  - concurrency (double check-in, double payment)
  - security validation (malformed / malicious input)
- No snapshot tests. No trivial UI tests.

## Handoff
- Run the `feature-handoff` skill after each feature, or when a session gets long.
- Run the `security-audit` skill before declaring a feature branch ready.

## When unsure
- Ask. Do not invent schema, env vars, scripts, or APIs.
- If a change outside the task's scope seems necessary, stop and explain instead of doing it.

## Pointers
- Detailed rules live in `.claude/rules/`, loaded by `paths:` glob.
- If new DB, action, route, or Redis code falls outside the globs, update them in the same change.

## Source-of-truth docs
- Product scope: [docs/PRD.md](docs/PRD.md)
- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Design system: [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md)
- Current state and next step: [docs/handoff.md](docs/handoff.md)