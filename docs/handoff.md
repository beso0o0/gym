# Handoff

## Branch
feat/qr-checkin (from develop @ bd849eb). Uncommitted on purpose: the owner reviews and commits.

## Done
- QR gate check-in. `/check-in` (MEMBER) shows a server-rendered QR code for a 60s HMAC-SHA256 token `{userId, exp, nonce}` and refreshes it 10s before expiry. Rotation: `GATE_TOKEN_SECRET_PREVIOUS` is accepted until `..._UNTIL`. Signatures are compared with `timingSafeEqual`.
- `POST /api/gate/check-in` (TRAINER/ADMIN). Order: session, role, JSON/Origin checks, Zod body, rate limit, token, nonce (Redis `SET NX`), membership (cache, then Postgres), then cooldown and insert in one transaction under `pg_advisory_xact_lock` per member. `check_ins.token_nonce` is UNIQUE.
- Memberships: new `frozen` status and `frozen_at`. ADMIN-only actions `freezeMembership`, `unfreezeMembership` (gives the frozen time back on `ends_at`) and `renewMembership`, with no UI. Migration `drizzle/0004_green_pestilence.sql`.
- Redis (`lib/redis/`, ioredis):
  - Fail-fast client: 200ms command timeout, no offline queue, 1 retry.
  - Membership cache `gym:membership:<id>` (60s TTL). Every membership write calls `invalidateMembershipCache()` after commit. A generation counter stops an in-flight fill from re-caching a stale state.
  - Rate limits: `MULTI INCR + PEXPIRE NX`, per staff and per IP (IP only when `GATE_TRUSTED_PROXY_HOPS` > 0). These fail OPEN.
- Redis down: check-ins go through Postgres, and nonce, cooldown and concurrency guarantees still hold.
- Env: `REDIS_URL` and `GATE_*` are in the Zod schema and `.env.example`. CI has a throwaway `GATE_TOKEN_SECRET`.
- Tests: 132 in 14 files (new: gate-token, gate-check-in, gate-redis, membership-freeze). Tests use Redis DB 15.
- Approved outside the original file list: `lib/actions/memberships.ts`, the `proxy.ts` matcher, the AppShell nav link, `ci.yml`. New dependencies: ioredis, qrcode, @types/qrcode.

## Pending
- Owner sets `GATE_TOKEN_SECRET` (32+ chars) in `.env`. Until then lib/env fails at startup and in tests.
- Owner runs `pnpm db:migrate` on the dev DB. Not run here; only the test DB was migrated.
- Audit lows still open:
  - The Origin check may reject legitimate requests behind a reverse proxy.
  - Token minting has no rate limit.
  - The renew date has no upper bound.
  - The gate data functions take ids, not a SessionUser.
- No staff scanner UI yet: scans are made via fetch/curl from a staff session.
- `feat/auth-hardening` items from earlier (login rate limit etc.) are unchanged.

## Known issues
- TRAINER can check in any member and sees their name, by design (the gate device). This is a documented exception to "assigned members only".
- Per-IP rate limit is off at the default `GATE_TRUSTED_PROXY_HOPS=0`: route handlers don't expose the socket IP.
- Membership is checked just before the check-in transaction, not inside it. A freeze committing in that window of milliseconds still admits one scan.
- After a Docker restart Postgres needs ~15s; global-setup retries. `pnpm build` needs network (next/font/google).
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (14 files, 132 tests)
- pnpm build: pass (`/check-in` Partial Prerender, `/api/gate/check-in` dynamic)

## Manual test checklist
- [ ] Set `GATE_TOKEN_SECRET` in `.env`, then run `pnpm db:migrate`, `pnpm db:seed` and `pnpm dev`.
- [ ] Sign in as nour@gym.local in Incognito or on a phone. On /check-in the QR shows a countdown and refreshes before 0s.
- [ ] In a second browser, sign in as coach.mona@gym.local (TRAINER). Decode the QR with any scanner app, then in DevTools run `fetch('/api/gate/check-in',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'<token>'})}).then(r=>r.json())`. Expect `{ok:true, member:{name}}`.
- [ ] Repeat the same fetch, with the same token: expect REPLAYED (409). A new token within 5 min: expect COOLDOWN.
- [ ] Wait 60s+ and use a stale token: expect EXPIRED. Change one character of a token: expect INVALID_TOKEN.
- [ ] Forbidden role: run the same fetch from nour's (MEMBER) session, expect 403. Signed out, expect 401. Nothing is written to `check_ins`.
- [ ] IDOR: the body accepts only `{token}`. Sending an added `userId` gives 400 INVALID_TOKEN.
- [ ] Freeze in the DB (`update memberships set status='frozen', frozen_at=now() where ...`), then scan with a fresh token. A raw DB edit skips invalidation, so expect ok for up to 60s (cache TTL), then FROZEN. (Through `freezeMembership` the next scan is FROZEN immediately; tests cover this.)
- [ ] Run `docker compose stop redis`, then scan with a fresh token: ok in under 1s, no Redis text in the response, one warning in the server log. Replaying gives REPLAYED. Run `docker compose start redis` afterwards.
- [ ] Concurrency: fire two fetches with two fresh tokens for the same member in `Promise.all`: exactly one is ok and the other is COOLDOWN.

## Next step
Owner: set `GATE_TOKEN_SECRET`, run the manual checklist, review and commit `feat/qr-checkin`, then open the PR into develop.
