# Handoff

## Branch
claude/friendly-hopper-ph5cmz (from develop @ d96b3a7). No migration.

## Done
- README written and merged into develop (PR #24).
- **Demo login** (this branch): the login page shows a demo member account when `DEMO_LOGIN_EMAIL` and `DEMO_LOGIN_PASSWORD` are both set; nothing is shown otherwise. No password is in the repo.
- **Seed:** a remote seed now needs `SEED_OWNER_PASSWORD` (16+ characters, different from `SEED_PASSWORD`). It sets the owner's password on every remote run and deletes the owner's sessions. Member passwords are still set only when the account is created. Local seed unchanged.

## Pending
- Owner, **in this order**: (1) run the remote seed from this branch with a new owner password (`docs/DEPLOY.md` §3.4), (2) set `DEMO_LOGIN_EMAIL` and `DEMO_LOGIN_PASSWORD` in Vercel Production, (3) merge the PR and get it to `main`.
- PR #25 (develop -> main) is open: the promote workflow failed to enable auto-merge ("Pull request is in unstable status").
- Seed classes are all dated within 5 days of the run, so the live schedule empties. Owner plans to change this.
- Branch `feat/remove-deploy-doc` (unmerged) deletes `docs/DEPLOY.md`, which this branch edits: expect a conflict.
- Security audit lows (this branch): nothing checks that `DEMO_LOGIN_EMAIL` is a MEMBER account; visitors share the demo account and can change its bookings.
- `docs/DEPLOY.md` still describes `GATE_TRUSTED_PROXY_HOPS` as a gate-only setting; login and sign-up limits depend on it too.
- Earlier review findings still open: no class-management UI and re-seed keeps strangers' bookings, admin renewal date, freezing a future plan, flagged payments cannot be resolved, DB timeouts, lost cache invalidation on a cold Redis client, error pages, bookings kept on freeze, future plans shown as active.
- `idempotency_keys`, `stripe_events` and expired sessions are never cleaned up.
- Carried over: route livemode guard before going live; no rate limit on check-in codes or freeze/unfreeze; webhook event fields not Zod-parsed; no `sslmode=require` check on Vercel; `docs/ARCHITECTURE.md` outdated (Redis, deploy topology).

## Known issues
- A fresh migration fails on Postgres 16 ("unsafe use of new value of enum type"); CI and production use 17.
- First Redis call on a cold function instance misses while TLS connects; that request takes the fallback.
- The seed gives Nour 4 upcoming bookings, so demo visitors can book only one more class before the cap of 5.
- Vercel Hobby is personal/non-commercial only.
- Approved exceptions (owner decision) to "TRAINER: assigned members only": a TRAINER can freeze/unfreeze and search ANY member, and scan any member at the gate.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (28 files / 261 tests; local Postgres 16 with migrations applied one by one, Redis; CI is authoritative)
- pnpm build: pass (local)

## Manual test checklist
- [ ] Vercel without the two `DEMO_LOGIN_*` variables: `/login` shows no demo box. With both: it shows them; `/register` never does.
- [ ] Sign in with the shown account -> member dashboard. `/staff` shows no staff data (ADMIN and TRAINER only).
- [ ] The demo password does NOT sign in as the owner. The new owner password does, and `/staff` loads.
- [ ] As the demo member, request another member's booking by ID -> not found.
- [ ] Remote seed without `SEED_OWNER_PASSWORD`, or equal to `SEED_PASSWORD` -> refused, nothing written.
- [ ] Only one of the two `DEMO_LOGIN_*` variables set -> the build fails, naming the variable.

## Next step
Owner: the three ordered steps under Pending.
