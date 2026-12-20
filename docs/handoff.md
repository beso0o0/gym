# Handoff

## Branch
feat/checkout-rate-limit (from develop @ d5a734d, after PR #16 merged the staff portal). Uncommitted: checkout rate limit + webhook livemode guard.

## Done
- **Checkout rate limit (closes the open medium finding):** `startRenewalCheckout` / `startPurchaseCheckout` in `lib/payments/checkout.ts` go through `rateLimitedCheckout`:
  1. Replay check WITHOUT the lock (`UNIQUE (user_id, idempotency_key)`): a stored attempt returns its URL and is not counted.
  2. Redis counter `gym:ratelimit:checkout:<userId>`, `CHECKOUT_RATE_LIMIT = 5` per `CHECKOUT_RATE_WINDOW_MS = 10 min`, shared by renewal and purchase, checked BEFORE the transaction/lock/Stripe. Over → `RATE_LIMITED`, no Stripe call, no row.
  3. Per-user advisory lock taken with `pg_try_advisory_xact_lock` (fixes the audit medium "limit bounds attempts, not concurrent connections"): if another checkout of this member is already running, the attempt gets `CONFLICT` at once instead of holding a pooled connection while it waits. Each member holds at most one connection in checkout, whether Redis is up or down.
  4. Redis down: not failed open. Under that lock, count the member's `payments` rows (any status) created in the last 10 min; ≥ 5 → `RATE_LIMITED`.
  - Behaviour change: concurrent attempts used to queue and all get the same URL. Now one proceeds and the others get `CONFLICT`; a later attempt replays (same key) or gets the open checkout's URL (new key). Still one Stripe call and one row. The button shows "A checkout is already being opened. Wait a moment and try again." and keeps the attempt key.
  - UI: `RATE_LIMITED` → "Too many attempts. Try again in a few minutes." (`lib/ui/booking-errors.ts`, `CheckoutButton`).
  - Owner-approved edits outside the original file list: `"RATE_LIMITED"` added to `DOMAIN_ERROR_CODES` (`lib/data/errors.ts`); `lib/redis/rate-limit.ts` gained `countInWindow()` (the MULTI INCR + PEXPIRE NX body); `hitRateLimit` uses it with unchanged fail-open behaviour for the gate.
- **Webhook livemode guard (closes that low):** `app/api/stripe/webhook/route.ts` returns 400 `LIVEMODE_REJECTED` for a verified `livemode: true` event when `NODE_ENV !== "production"`; nothing written; log has event id and type only.
- Tests: new `tests/checkout-rate-limit.test.ts` (7: 6th attempt limited incl. purchase, same-key replay not counted, window reset, Redis-down Postgres cap + window, Redis-down cap under concurrency, and "a burst while one checkout waits on Stripe leaves no session waiting in `pg_locks`" with Redis up and down; that last test fails with the old blocking lock). `tests/stripe-webhook.test.ts` +1 (livemode). Three existing concurrency tests (`payments-checkout` same-key and different-key, `membership-onboarding` five purchases) now expect one ok + the rest `CONFLICT`.

## Pending
- Owner: run the manual checklist below, review and commit, then open the PR into develop.
- Limitation: two concurrent requests with the same NEW idempotency key both count once against the limit (the loser gets `CONFLICT`; a retry with that key replays). The button blocks double-clicks while pending, so this needs two tabs or a crafted client.
- Security audit lows still open: the replay lookup runs before the Redis check, so replays and over-limit requests each cost one indexed SELECT with no limit; the fixed window allows ~10 attempts across a window boundary or right after Redis comes back (fix: always run the Postgres row count under the lock).
- Redis-down fallback counts rows only: attempts that reuse a live pending checkout or fail state checks create no row and are not capped there (they make no Stripe call either).
- `docs/ARCHITECTURE.md` was not updated with the checkout rate limit (out of the allowed file list).
- The old `admin@gym.local` row is still in the local dev DB (ADMIN, dev password). Not deleted on purpose (audit/check-in rows may reference it). Delete or demote it by hand if you want it gone.
- No TRAINER account is seeded any more. To check the trainer view by hand, register a user and set `role = 'TRAINER'` in the DB.
- Audit lows: freeze/unfreeze actions return the full membership row to a TRAINER; freeze-desk rows put member user ids in the RSC payload (React keys); a TRAINER can unfreeze an ADMIN's freeze; no rate limit on freeze/unfreeze.
- Lows (earlier): flagged paid purchase has no refund/apply action; arbitrary admin plan dates; "Add plan" for a non-today date starts 00:00 UTC; no `volt-warning` token.
- Carried over, not re-verified: one-time `STRIPE_PRICE_ID`; webhook event fields not Zod-parsed, Copy token visible in production, Origin check behind a proxy, no rate limit on token minting.

## Known issues
- Approved exceptions (owner decision) to "TRAINER: assigned members only": a TRAINER can freeze/unfreeze and search ANY member (name, state, end date; email searchable, never shown), and scan any member at the gate.
- Plans frozen before 0008 have `frozen_by` NULL (no "Frozen by" shown).
- Re-seeding resets Nour to active but leaves `frozen_at`/`frozen_by`; not visible. A plan Karim bought in a demo is not removed by the seed.
- A tab still open on old `/admin` or `/trainer` sends its Server Actions to a URL that now redirects; reload the page.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (25 files, 224 tests)
- pnpm verify: exit 0
- pnpm build: exit 0

## Manual test checklist
- [ ] `pnpm dev`, sign in as a member in the renewal window (or with no plan). Click Renew/Get a membership, go back from Stripe to /membership; repeat. The 6th new attempt within 10 min → "Too many attempts. Try again in a few minutes."; no new `payments` row. (Earlier clicks reuse the one open checkout, so only one Stripe session exists.)
- [ ] After 10 min (or `DEL gym:ratelimit:checkout:<userId>` in the dev Redis) → the button works again.
- [ ] `docker compose stop redis`: checkout still opens (not failed closed). The 5-rows-per-10-min Postgres cap is covered by `tests/checkout-rate-limit.test.ts` (hard to reach by hand: a cancelled checkout stays open and is reused). `docker compose start redis` afterwards.
- [ ] Network retry: with DevTools offline after clicking, go back online and click again → same Checkout page, does not use up an attempt.
- [ ] `stripe trigger` / CLI forward of a live-mode event to the local webhook → 400 LIVEMODE_REJECTED, nothing in `stripe_events`.

## Next step
Owner: run the manual checklist, review the diff on `feat/checkout-rate-limit`, commit, and open a PR into develop. Then pick the next audit low (e.g. Zod-parse webhook event fields, or rate-limit freeze/unfreeze and token minting).
