# CLAUDE.md

## Stack
Gym Management System: Next.js 16.5 (App Router, no `src/`), TypeScript strict, Tailwind 4, pnpm, PostgreSQL via Drizzle ORM, Redis via Docker Compose, Zod. Roles: ADMIN, TRAINER, MEMBER.

- Next.js 16 differs from training data: read the relevant guide in `node_modules/next/dist/docs/` before writing Next code (see `AGENTS.md`).

## Session start
- Read `docs/handoff.md` if it exists. Continue from its "Next step".
- Run `git status` and `git branch --show-current` before any edit.

## Git
- Work only on `feat/<short-name>` branches. One feature per branch.
- Never commit, push, or merge to `main` (this repo's default branch is currently `master`; same rule).
- Small commits, conventional messages (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).
- Do not push unless asked.

## Quality gates
- `pnpm lint`, `pnpm typecheck`, `pnpm test` must ALL pass before a task is "done".
- A missing script is reported as MISSING, never as passed.
- Never claim success without showing the command output.

## Authorization (RBAC)
- Enforce server-side only, via ONE shared role helper. No ad-hoc inline role checks.
- If the helper does not exist yet, ask before creating it.
- Every server action, route handler, and non-public read starts with: session check, then role check.
- Hiding UI is not authorization.

## IDOR
- Never trust client-supplied IDs.
- Scope every query by user and role:
  - MEMBER: own records only.
  - TRAINER: assigned members only.
  - ADMIN: all.
- Put ownership in the WHERE clause. Never fetch first and check after.

## Validation
- Parse ALL external input with Zod at the boundary: forms, route params, search params, route bodies, headers/cookies used in logic.
- Derive types from schemas (`z.infer`). No hand-written duplicate types.
- Whitelist fields explicitly. No mass assignment (never spread raw input into insert/update).

## Secrets
- Never read aloud, log, print, or commit `.env*` values.
- Never expose secrets via `NEXT_PUBLIC_`.
- Validate env with Zod at startup; fail fast on invalid config.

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
- Ask. Do not invent schema, env vars, or APIs.
- If a change outside the task's scope seems necessary, stop and explain instead of doing it.
