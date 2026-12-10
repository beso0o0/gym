# Handoff

## Branch
feat/class-bookings (from develop @ 0496f78; PR into develop, not yet opened)

## Done
- Merged earlier: Phase 1 (schema, session auth, `requireRole()`, scoped data access, 44 tests); develop -> main promotion flow (PR #3; promotion PR #4 was opened by promote.yml).
- Schema: `gym_classes.ends_at` (migration 0001 nullable, 0002 custom backfill `starts_at + 60 min`, 0003 NOT NULL + CHECK `ends_at > starts_at`), `class_status` enum (scheduled|cancelled, default scheduled), `idempotency_keys` (UNIQUE (user_id, key), created_at index, FK cascade).
- `bookClass(viewer, { classId, idempotencyKey })`: in one transaction, claim key (INSERT ON CONFLICT DO NOTHING) -> lock class FOR UPDATE -> gates: NOT_FOUND, INVALID_STATE (cancelled/started), MEMBERSHIP_REQUIRED (active, `starts_at <= class start < ends_at`, read FOR SHARE), CONFLICT (already booked), CLASS_FULL -> write -> store outcome on the key. Replay returns stored outcome; same key + different request -> CONFLICT.
- `cancelBooking`: `CANCELLATION_CUTOFF_MS` (2h) in lib/data/bookings.ts; members only (staff exempt); CANCELLATION_CLOSED inside cutoff; double cancel returns ok + cancelled booking.
- `createClass` requires `endsAt` (lib/data/classes.ts: one field, approved).
- Tests: 64 (20 new): 10-member stress, 10 parallel same-key retries, key conflict, key scoping per user, stored-error replay, 6 membership-gating cases, cancelled/past class, cutoff, admin bypass, double cancel (serial + parallel).
- Mutation check: no FOR UPDATE -> stress test fails 3/3; no key claim -> retry test fails 2/2; both -> both fail. Restored from git.
- Security audit run: 0 critical/high, 1 medium, 3 low (below).

## Pending
- Push branch and open PR into develop (owner reviews; do not merge from here).
- `feat/member-ui` (next branch, from develop): Volt Night theme (prototype A; PNGs untracked in app/prototype/ -> move to docs/design/), login/register pages on the existing auth actions, proxy.ts convenience redirects only, dashboard, schedule, my bookings, membership pages. Client generates one idempotency key per booking attempt and reuses it on retry.
- `feat/auth-hardening`: rate limit login/register, and also `bookClass` per user; prevent overlapping active memberships; `cancelBooking` -> `requireRole(...)`; remaining low items from the previous audit.
- Audit medium: `idempotency_keys` grows unbounded (every attempt writes a row). Add cleanup (delete where created_at < now - 24h) + rate limit.
- Audit low: time checks use app clock, not DB `now()`; cancelling a class must also cancel its bookings (no cancel-class action yet).

## Known issues
- A stored domain error is replayed for its key (e.g. CLASS_FULL stays CLASS_FULL after a spot frees). Intended: a new attempt needs a new key.
- Vite warns "ESM syntax in a file loaded as CommonJS" for vitest.config.ts. Warning only.
- vitest@5.1.2 engines exclude local Node 25.2.1 (owner keeps it). CI uses Node 24.
- Postgres init script runs only on first volume creation; create `gym_test` manually if missing.
- In Git Bash on Windows, `git cat-file -e origin/develop:path` gets mangled by path conversion; prefix with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (5 files, 64 tests)

## Manual test checklist
- [ ] MEMBER with active plan books a future class: ok; booking row `booked`.
- [ ] Same request resent with the same idempotencyKey: same booking id, no second row.
- [ ] Same key, different classId: CONFLICT, nothing written.
- [ ] MEMBER with no/expired/cancelled/future plan: MEMBERSHIP_REQUIRED.
- [ ] Cancelled class, past class: INVALID_STATE. Full class: CLASS_FULL.
- [ ] TRAINER / ADMIN / anonymous call bookClass: FORBIDDEN / FORBIDDEN / UNAUTHENTICATED.
- [ ] Member A cancels member B's booking id: NOT_FOUND, B's booking unchanged.
- [ ] Malformed classId or idempotencyKey, missing key, extra `userId` field: INVALID_INPUT, no key row written.
- [ ] Cancel > 2h before start: ok; cancel again: ok, same cancelled booking; < 2h: CANCELLATION_CLOSED.
- [ ] Fire 10 parallel bookings at a capacity-1 class from 10 members: exactly 1 booked.
- [ ] `pnpm db:migrate` on a DB with existing classes: ends_at backfilled, no NULLs.

## Next step
Open the PR feat/class-bookings -> develop and review it; once merged, branch `feat/member-ui` from develop.
