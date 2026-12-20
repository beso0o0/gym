# Handoff

## Branch
feat/deploy-vercel (from develop @ 52345bc). Not pushed. Runbook: [docs/DEPLOY.md](DEPLOY.md).

## Done
- **Free-tier deploy prep** (Vercel Hobby fra1, Neon Free pooled/direct, Upstash rediss://, Stripe test mode only):
  - `db/index.ts`: postgres-js `prepare: false` (PgBouncer transaction mode), max 5 in production / 10 locally, `idle_timeout` 20 s, `max_lifetime` 30 min, `connect_timeout` 10 s. All advisory locks were already transaction-scoped.
  - `lib/env.ts`: `sk_test_` required in **every** environment, production included (owner decision: never live mode; the webhook livemode guard is off under NODE_ENV=production). With `VERCEL_ENV` set: a localhost `DATABASE_URL` is refused and `REDIS_URL` must be `rediss://`. Local `next build` is unaffected. New pure `parseServerEnv()`.
  - `scripts/seed-guard.ts` + `scripts/seed.ts`: a hosted DB is seeded only with an explicit opt-in. `SEED_REMOTE_HOST` must equal the DB host exactly, and `SEED_PASSWORD` must be ≥16 chars and not the dev password. Never printed. Production and test DBs are still refused. Seed vars are Zod-parsed; the seed client uses `prepare: false`.
  - `.env.example`: names only (VERCEL_ENV note, SEED_* commented, HOPS=1 on Vercel).
  - Tests: new `tests/env.test.ts` (7), `tests/seed-guard.test.ts` +6.
- Unchanged on purpose: `lib/redis/client.ts` (ioredis handles rediss:// and the timeouts are fine in-region), `drizzle.config.ts` (a session `DATABASE_URL` overrides `.env`), `next.config.ts` (no `allowedOrigins` needed on Vercel).
- Verified: dry-run `pnpm db:seed` against a fake remote host refuses without the opt-in, with a host mismatch, and with a short password (exit 1, no connection made). `pnpm build` passes locally.

## Pending
- Owner: review, then push and open a PR into develop. After the promote to main, do the dashboard steps in `docs/DEPLOY.md` §3 in order.
- Not verified here (needs the live services): Upstash support for `PEXPIRE … NX`, Neon `channel_binding` URL param vs postgres-js, pnpm 12 detection on Vercel, and the whole live smoke test (DEPLOY.md §4).
- Security audit lows (this branch): no `sslmode=require` check on Vercel; `isLocalUrl` misses 0.0.0.0, 127/8 and private ranges; seed reads `process.env` (Zod-parsed); a remote re-seed resets the demo accounts' plan and bookings; the DEPLOY.md BSTR snippet leaves a plaintext copy in memory.
- Carried over: route livemode guard should compare against the key mode before going live; Copy token visible in production; webhook event fields not Zod-parsed; no rate limit on token minting or freeze/unfreeze; checkout-limit lows from the previous audit.
- `docs/ARCHITECTURE.md` does not mention the deploy topology (outside the allowed file list).

## Known issues
- First Redis call on a cold function instance (or after a reconnect) misses while TLS connects (`enableOfflineQueue: false`), and that request takes the safe fallback.
- Vercel Hobby is personal/non-commercial only.
- Approved exceptions (owner decision) to "TRAINER: assigned members only": a TRAINER can freeze/unfreeze and search ANY member, and scan any member at the gate.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (26 files, 237 tests)
- pnpm build: pass (local)

## Manual test checklist
- [ ] Local unchanged: `pnpm dev`, then sign in as Nour, Karim and Mona with the dev password. Check-in, booking and checkout work.
- [ ] Local `pnpm db:seed` (no SEED_* set) still seeds and prints the dev password.
- [ ] A `sk_live_`-shaped key in `.env` → `pnpm dev` refuses to start with `STRIPE_SECRET_KEY` named, value not shown.
- [ ] Forbidden/IDOR/concurrency: no app logic changed; the existing suite covers it (237 pass). On the live URL, run the DEPLOY.md §4 smoke test: unauthenticated gate POST → 401, `/staff` → `/login`, token replay → REPLAYED, a second check-in → COOLDOWN.

## Next step
Owner: review the diff on `feat/deploy-vercel`, push, open the PR into develop. After it reaches main, follow `docs/DEPLOY.md` §3 steps 2–9.
