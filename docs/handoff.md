# Handoff

## Branch
feat/core-schema-auth (local only, not pushed)

## Done
- docker-compose.yml: postgres:17-alpine on 127.0.0.1:5433, redis:7-alpine on 127.0.0.1:6381, healthchecks, named volumes; init script creates `gym_test`. Both containers verified healthy.
- Drizzle schema + migration `drizzle/0000_init.sql` (users, sessions, memberships, gym_classes, bookings), applied with `pnpm db:migrate`. Scripts: db:generate, db:migrate, db:studio.
- `lib/env.ts`: Zod env, fails fast; tests refuse to run if TEST_DATABASE_URL equals DATABASE_URL.
- Session auth (`lib/auth`): argon2id, 32-byte token with only its SHA-256 hash stored, hardened 30-day cookie, rotation on login, logout deletes the row, expired sessions rejected and deleted. `getCurrentUser`, `requireUser`, `requireRole`, `hasRole` (single role check).
- Server actions in `lib/actions/` (auth, classes, bookings, memberships) with Zod strictObject input; row scopes in WHERE (`lib/data/scopes.ts`); out of scope means NOT_FOUND.
- Booking: class-row FOR UPDATE lock plus UNIQUE (user_id, class_id) backstop. Mutation-tested: removing the scope or the lock makes tests fail.
- 44 Vitest tests: auth, RBAC, IDOR, booking rules, concurrency, membership transitions, malformed input.

## Pending
- Decisions in effect: uppercase roles; Postgres 17/5433, Redis 7/6381; trainers see only members booked into their own classes (no assignment table); `requireRole()` approved; pnpm + `pnpm verify` gate.
- CI: `.github/workflows/ci.yml` sets no TEST_DATABASE_URL and points DATABASE_URL at gym_test, so `pnpm test` will fail in CI. Needs an owner decision on the CI change.
- Security audit (3 medium): no rate limit on login/register (Redis); overlapping active memberships possible.
- Security audit (low): trainer access never expires for old bookings; trainers see member emails; explicit roles on requireUser actions; `lower(email)` unique index; expired-session cleanup; `__Host-` cookie; future-only class startsAt; pagination.
- Membership and booking status enum values are lowercase (as originally specified). Confirm or switch to uppercase.
- No UI pages yet (by design for Phase 1).

## Known issues
- Vite warns "ESM syntax in a file loaded as CommonJS" for vitest.config.ts (package.json has no `"type": "module"`). Warning only.
- vitest@5.1.2 declares engines ^22.12 || ^24 || >=26; local Node is 25.2.1 (owner chose to keep it). Tests pass.
- `pnpm-workspace.yaml` allows the esbuild build script (needed by drizzle-kit under pnpm 12).
- Postgres init script runs only on first volume creation. If `gym_test` is missing, recreate the volume or create it manually.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (5 files, 44 tests)

## Manual test checklist
- [ ] `docker compose up -d --wait` → both containers healthy; `pnpm db:migrate` applies cleanly.
- [ ] Register, login, logout as MEMBER: cookie is HttpOnly/Lax/Path=/; logout removes the session row.
- [ ] MEMBER calls createClass / deleteClass / createMembership directly → FORBIDDEN, nothing written.
- [ ] MEMBER A calls getBooking / cancelBooking / getMembership with B's ID → NOT_FOUND, B's rows unchanged.
- [ ] TRAINER lists members of another trainer's class → NOT_FOUND.
- [ ] Malformed or extra fields (e.g. `role`, `userId`) → INVALID_INPUT, nothing written.
- [ ] Two parallel bookings for the last spot → exactly one succeeds.

## Next step
Decide on the CI change (TEST_DATABASE_URL in ci.yml), then push feat/core-schema-auth and open a PR.
