# Handoff

## Branch
feat/public-abuse-limits (from develop @ fac04da). Not committed, not pushed. No migration, no new env variable.

## Done
- **Abuse limits for the public site** (review findings 1, 6, 7). All limits are named constants in `lib/redis/rate-limit.ts`:
  - Login: 30 attempts / 10 min per IP, then 5 failures / 10 min per IP + email. Never per email alone (the demo account is shared). The failure is counted before argon2 and forgotten on success, so parallel guesses cannot slip past.
  - Register: 30 attempts / hour per IP (owner decision: shared gym Wi-Fi), checked before argon2.
  - Booking: 20 attempts / 10 min per member. Replays of a stored key are answered first and not counted.
  - `hitStrictRateLimit`: like `hitRateLimit`, but with Redis down it counts in memory (`lib/redis/memory-limit.ts`, at most 10,000 keys) instead of failing open. Gate and checkout limits are unchanged.
  - `ipRateBucket` (`lib/gate/client-ip.ts`) groups IPv6 by /64. The IP comes from the existing `GATE_TRUSTED_PROXY_HOPS` (owner: already `1` in Vercel production). An unknown IP uses one shared bucket; the limit is never skipped.
- **Booking** (`lib/data/bookings.ts`): order is replay -> rate limit -> plan/class check without locks or writes -> transaction. In the transaction: idempotency key -> per-user advisory lock (`booking:<userId>`) -> class row -> membership row. Max 5 upcoming bookings per member (`MAX_UPCOMING_BOOKINGS`), new error `BOOKING_LIMIT`.
- UI messages for login, sign-up and the booking cap.
- Tests: `tests/auth-rate-limit.test.ts` (12), `tests/booking-limits.test.ts` (10). The fake `next/headers` supports a client IP per browser (`anonymous(ip)`).

## Pending
- `docs/DEPLOY.md` still describes `GATE_TRUSTED_PROXY_HOPS` as a gate-only setting; login and sign-up limits now depend on it too.
- Security audit lows (this branch): with Redis down or on a cold instance's first call, limits count per instance; parallel bookings by one member can briefly wait on several pooled connections (bounded by the rate limit); IPs and emails in Redis keys are hashed without a secret.
- Review findings not done yet: no class-management UI and re-seed keeps strangers' bookings (2), admin renewal date (3), freezing a future plan (4), flagged payments cannot be resolved (5), DB timeouts (8), lost cache invalidation on a cold Redis client (9), error pages (10), bookings kept on freeze (11), future plans shown as active (12).
- `idempotency_keys`, `stripe_events` and expired sessions are never cleaned up.
- Carried over: route livemode guard before going live; no rate limit on check-in codes or freeze/unfreeze; webhook event fields not Zod-parsed; no `sslmode=require` check on Vercel; `docs/ARCHITECTURE.md` outdated (Redis, deploy topology).
- Not verified (needs the live services): Upstash support for `PEXPIRE ... NX`, Neon `channel_binding`, the live smoke test (DEPLOY.md §4). If `PEXPIRE ... NX` is not supported, the new limits fall back to memory.

## Known issues
- First Redis call on a cold function instance misses while TLS connects (`enableOfflineQueue: false`); that request takes the fallback.
- The seed gives Nour 4 upcoming bookings, so demo visitors can book only one more class before the cap of 5.
- Vercel Hobby is personal/non-commercial only.
- Approved exceptions (owner decision) to "TRAINER: assigned members only": a TRAINER can freeze/unfreeze and search ANY member, and scan any member at the gate.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm verify: exit 0 (lint, typecheck, 28 files / 259 tests)
- pnpm build: exit 0 (local)

## Manual test checklist
- [ ] Wrong password 5 times, then the right one -> "Too many attempts. Try again in a few minutes."
- [ ] Sign up and sign in normally; no message appears.
- [ ] As Nour: book one more class (5 upcoming), then another -> the 5-bookings message. Cancel one, then book again.
- [ ] As Karim (no plan): "Membership needed" is still shown instead of Book.
- [ ] `docker compose stop redis`: login and booking still work, and are still limited. Start it again.

## Next step
Owner: review the diff, then commit, push and open the PR into develop.
