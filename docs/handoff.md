# Handoff

## Branch
claude/friendly-hopper-ph5cmz (with develop @ 9185c8d merged in). No migration.

## Done
- README written and merged into develop (PR #24).
- **Demo login** (this branch): the login page shows a demo member account when `DEMO_LOGIN_EMAIL` and `DEMO_LOGIN_PASSWORD` are both set; nothing is shown otherwise. No password is in the repo.
- **Seed:** a remote seed now needs `SEED_OWNER_PASSWORD` (16+ characters, different from `SEED_PASSWORD`). Every remote run sets the owner's and the two demo members' passwords, and deletes the owner's sessions. Local seed unchanged.

- **Daily demo refresh** (this branch): `GET /api/cron/refresh-demo` (Bearer `CRON_SECRET`), run by the cron in `vercel.json` at 01:00 UTC. Job in `lib/data/demo-refresh.ts`, weekly template in `lib/demo/schedule.ts`.
  - Adds missing classes up to 29 days ahead; never changes or deletes an existing class.
  - Resets the seeded member Nour only: active 30-day plan, 2 upcoming bookings, and the `DEMO_LOGIN_PASSWORD` if it changed.
  - Refuses (409, nothing written) if the seeded accounts are missing, `DEMO_LOGIN_EMAIL` is not Nour's, or the demo password is the owner's.
- **Vercel builds:** `ignoreCommand` in `vercel.json` builds only `main`.
- README: public demo login, "Known limits" updated.

## Pending
- Owner, **in this order**: (1) make sure the live owner password is not the demo password in the README (a remote seed with `SEED_OWNER_PASSWORD` sets a new one; the live database must have been seeded once), (2) in Vercel Production set `CRON_SECRET`, `DEMO_LOGIN_EMAIL` and `DEMO_LOGIN_PASSWORD` (the last two exactly as in the README), (3) merge the PR and get it to `main`, (4) run the cron job once from the Vercel dashboard instead of waiting for the night.
- PR #25 (develop -> main) is open: the promote workflow failed to enable auto-merge ("Pull request is in unstable status").
- The deploy runbook was removed from the repo (PR #21).
- Security audit lows (this branch): the login page shows the demo login even when the refresh refuses it; the refresh compares the demo password with the owner's only, not other staff; visitors share the demo account, its session and its booking rate limit until the daily reset.
- No alert when the cron fails: check the Vercel logs for `[cron]`.
- `GATE_TRUSTED_PROXY_HOPS` is described as a gate setting; login and sign-up limits depend on it too.
- Earlier review findings still open: no class-management UI and re-seed keeps strangers' bookings, admin renewal date, freezing a future plan, flagged payments cannot be resolved, DB timeouts, lost cache invalidation on a cold Redis client, error pages, bookings kept on freeze, future plans shown as active.
- `idempotency_keys`, `stripe_events` and expired sessions are never cleaned up.
- Carried over: route livemode guard before going live; no rate limit on check-in codes or freeze/unfreeze; webhook event fields not Zod-parsed; no `sslmode=require` check on Vercel; `docs/ARCHITECTURE.md` outdated (Redis, deploy topology).

## Known issues
- A fresh migration fails on Postgres 16 ("unsafe use of new value of enum type"); CI and production use 17.
- First Redis call on a cold function instance misses while TLS connects; that request takes the fallback.
- The seed gives Nour 4 upcoming bookings; the next refresh brings that down to 2.
- Vercel Hobby is personal/non-commercial only.
- Approved exceptions (owner decision) to "TRAINER: assigned members only": a TRAINER can freeze/unfreeze and search ANY member, and scan any member at the gate.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (29 files / 276 tests; local Postgres 17 and Redis 7 in Docker)
- pnpm build: pass (local)

## Manual test checklist
- [ ] `/api/cron/refresh-demo` without a header, or with a wrong secret -> 401. Run from the Vercel dashboard -> 200, and `[cron] demo refreshed` in the logs.
- [ ] After the run: `/classes` shows 28 days, the README login works, and it can book 3 classes but not a 4th.
- [ ] A real member's plan and bookings are the same before and after the run.
- [ ] Vercel without the two `DEMO_LOGIN_*` variables: `/login` shows no demo box. With both: it shows them; `/register` never does.
- [ ] Sign in with the shown account -> member dashboard. `/staff` shows no staff data (ADMIN and TRAINER only).
- [ ] The demo password does NOT sign in as the owner. The new owner password does, and `/staff` loads.
- [ ] As the demo member, request another member's booking by ID -> not found.
- [ ] Remote seed without `SEED_OWNER_PASSWORD`, or equal to `SEED_PASSWORD` -> refused, nothing written.
- [ ] Only one of the two `DEMO_LOGIN_*` variables set -> the build fails, naming the variable.

## Next step
Owner: the four ordered steps under Pending.
