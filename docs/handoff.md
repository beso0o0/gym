# Handoff

## Branch
`feat/public-demo` from `claude/friendly-hopper-ph5cmz`, including its two commits ahead of develop. No migration.

## Done
- **Owner decision** — Mona (`SEED_USER_IDS.owner`) is a public demo ADMIN with full ADMIN powers. She sees all members, including new sign-ups, and can manage their plans. Only Mona is barred from freezing Nour’s plan, including a replacement plan.
- Mona’s member queries mask non-seeded emails in SQL and search names plus seeded emails only. Other admins still see full emails. Registration warns visitors about public names and asks for made-up credentials.
- The sign-in page shows Member (Nour) and Admin (Mona) independently. Each optional email/password pair must be set together. The README lists both public demo logins too (owner decision, this is a showcase site).
- Local seed and daily refresh share six fixed sample members with disabled logins. Three active, one frozen, one expired, one without a plan. The refresh skips collisions with existing registrations.
- `GET /api/cron/refresh-demo` authenticates with `CRON_SECRET` at 01:00 UTC. It adds missing classes, restores sample plans, resets Nour’s 30-day plan and two upcoming bookings, and syncs configured demo passwords. Mona and Nour may share a password.
- Missing seed identities or a configured email mismatch abort the transaction (409). No real account is reset.
- Remote seed still requires a separate `SEED_OWNER_PASSWORD` and signs Mona out. Run the refresh after re-seeding. Vercel builds only main.

## Pending
- Confirm Mona and Nour exist. Configure `CRON_SECRET`, `DEMO_LOGIN_EMAIL` and `DEMO_LOGIN_PASSWORD` for Nour, and `DEMO_ADMIN_EMAIL` and `DEMO_ADMIN_PASSWORD` for Mona in Vercel. Use credentials intended for public display only.
- After deployment, run the cron once and check both logins. The login page displays configured credentials even if a refresh fails. Visitors share each account’s rate limits and activity.
- PR #25 (develop -> main) is open: the promote workflow failed to enable auto-merge ("Pull request is in unstable status").
- The deploy runbook was removed from the repo (PR #21).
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
- pnpm lint and pnpm typecheck passed.
- pnpm test passed (29 files, 279 tests, local PostgreSQL 17 and Redis 7).
- Local seed ran twice. Confirmed six sample rows with the expected plan states.
- pnpm build passed locally (16/16 pages).

## Manual test checklist
- [ ] Check each demo pair separately and together on /login. An incomplete pair should fail validation.
- [ ] Register with made-up data. Confirm the notice appears above the form and role injection fails.
- [ ] As Mona, find the signup by name only, confirm masking and freeze its plan. Freezing Nour should fail.
- [ ] Another ADMIN can search full emails. A TRAINER can use the freeze desk but cannot list admin data.
- [ ] As Nour, book a class. Request another member’s booking by ID and expect not found. Admin actions should be forbidden.
- [ ] Call the cron without a valid secret and expect 401. After an authorized run, check sample states and unchanged real plans.

## Next step
Configure both public demo pairs in Vercel before deploying.
