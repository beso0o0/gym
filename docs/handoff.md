# Handoff

## Branch
feat/member-ui (from develop @ aa7b086; PR into develop, not yet opened)

## Done
- Reviewed the unreviewed WIP commit `a7f61f2` (written by another AI model) against CLAUDE.md, `.claude/rules`, the Next 16 docs and the Volt Night design. It is kept as the baseline commit; the review fixes are separate commits on top, so `git diff a7f61f2..HEAD` is "WIP vs reviewed".
- Member UI (Volt Night A): `/login`, `/register`, `/dashboard`, `/classes`, `/bookings`, `/membership`; `proxy.ts` (cookie-shape redirects only); TRAINER/ADMIN get a "Staff area coming soon" screen and no member data. Every member page calls `getMemberGate()` (requireRole MEMBER) itself, not just the layout.
- Review fixes: proxy lets Server Action POSTs through; Book/Cancel refresh after stale-state errors and route UNAUTHENTICATED to /login (idempotency key still reused only after a no-response failure); no Cancel button inside the 2h window or for a cancelled class; ScheduleView rewritten (duplicate featured card removed, ARIA tabs replaced by a pressed-button filter, per-class "Membership needed" hint); AppShell gets only the name; focus ring, skip link, list semantics, placeholder contrast.
- Reads bounded: schedule = next 28 days; bookings = all upcoming + 50 most recent past.
- `lib/ui/dates.ts`: DST-safe `cairoWallTime`, calendar-day `membershipProgress`, `formatCancellationDeadline`; week is Sat..Fri in Africa/Cairo.
- `pnpm db:seed` (dev only): guard refuses production, non-local hosts and the test DB; every run resets the demo data (upserts, one transaction). Accounts: nour@gym.local (active plan), karim@gym.local (no plan), coach.mona@gym.local, admin@gym.local; local-only password is printed by the seed script.
- `tests/global-setup.ts` waits (max 30s) for the test DB before migrating (Docker restart race, see Known issues).
- Tests: 87 in 9 files (new: dates incl. DST, proxy, seed guard, bounded reads).

## Pending
- Open the PR feat/member-ui -> develop (owner reviews; do not merge from here).
- Owner decision: real gym name (`lib/ui/brand.ts`, currently "Volt Gym"; the design only has "[GYM NAME]").
- Not built: staff (trainer/admin) UI; room/studio names (no column, schema unchanged); class cancel action.
- `feat/auth-hardening`: rate limit login/register/bookClass; overlapping active memberships; `cancelBooking` action -> `requireRole(...)`; idempotency_keys cleanup; cancelling a class must cancel its bookings; app clock vs DB `now()`; other lows from the earlier audit.

## Known issues
- Dev only: the first hit of a member route as a staff user (or a stale cookie) logs Next "instant navigation" validation errors because the page segment is intentionally not rendered. Member requests log none; `pnpm build` is clean. Opt-out if it gets noisy: `export const instant = false`.
- After a Docker Desktop restart Postgres spends ~15s in crash recovery and the port can drop connections (`write CONNECTION_CLOSED`); global-setup now retries. If it persists once Docker is idle, restart Docker Desktop.
- `pnpm build` needs network (next/font/google).
- Vite warns "ESM syntax in a file loaded as CommonJS". vitest@5.1.2 engines exclude local Node 25.2.1 (owner keeps it); CI uses Node 24.
- Postgres init script runs only on first volume creation; create `gym_test` manually if missing.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (9 files, 87 tests)
- pnpm build: pass (all routes Partial Prerender, Proxy registered)

## Manual test checklist
- [ ] `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`, open http://localhost:3000.
- [ ] Signed out, /dashboard goes to /login. Sign in as nour@gym.local: dashboard matches the design; HIIT Express is "Today" with cancellation closed and no Cancel button.
- [ ] /classes: Book "Spin 45" (last seat) -> Booked; "Boxing Basics" shows Full.
- [ ] /bookings: Cancel "Strength Foundations" works; HIIT Express has no Cancel button.
- [ ] DevTools Network Offline, click Book: retry message; back online, click again: one booking only.
- [ ] Sign out; coach.mona@gym.local sees the staff screen on every member URL; karim@gym.local sees "Membership needed".
- [ ] Tab through a page: focus ring visible; skip link works. Re-run `pnpm db:seed`: demo data is reset.

## Next step
Open the PR feat/member-ui -> develop and review it; once merged, branch `feat/auth-hardening` from develop and start with login rate limiting.
