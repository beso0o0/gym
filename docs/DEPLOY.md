# Deploy runbook: free tier (Vercel Hobby + Neon + Upstash + Stripe test mode)

Target: Vercel Hobby, functions in **fra1** (Frankfurt) · Neon Free Postgres 17, AWS eu-central-1 · Upstash Redis Free, eu-central-1 (TLS) · Stripe **test mode only**. Deploys from `main`.

> Vercel Hobby is for personal, non-commercial use. This setup is for a demo/portfolio deploy. A real gym taking real payments needs a paid plan and a deliberate switch to Stripe live mode (see "Going live" below).

Never paste a connection string, key or secret into a file, a chat, a commit or a shell command line. Paste them only into the Vercel/Neon/Upstash/Stripe dashboards, or into a masked `Read-Host -AsSecureString` prompt.

---

## 1. What the code expects

| Concern | Setting | Where |
|---|---|---|
| App DB | Neon **pooled** URL (`-pooler` host), `sslmode=require` | `DATABASE_URL` on Vercel |
| Migrations + demo seed | Neon **direct** URL, from your PC only | shell session |
| Pool | `prepare: false`, max 5 per instance, idle 20 s, connect timeout 10 s | `db/index.ts` |
| Redis | Upstash `rediss://` URL, ioredis, 200 ms command / 500 ms connect timeouts | `lib/redis/client.ts` (unchanged) |
| Stripe | `sk_test_` key required in every environment | `lib/env.ts` |
| Client IP for the gate rate limit | `GATE_TRUSTED_PROXY_HOPS=1` | Vercel env |
| Hosted checks | with `VERCEL_ENV` set: no localhost `DATABASE_URL`, `REDIS_URL` must be `rediss://` | `lib/env.ts` |

Notes:
- PgBouncer transaction mode is safe here: every advisory lock is transaction-scoped (`pg_advisory_xact_lock`, `pg_try_advisory_xact_lock`), and there is no session `SET` or `LISTEN`.
- If the URL copied from Neon contains `&channel_binding=require` and the app or migrate fails with "unrecognized configuration parameter", remove that parameter and keep `sslmode=require`.
- Redis is a fast path only. The first Redis call on a fresh function instance can miss while TLS connects; it falls back safely (Postgres decides nonce, cooldown and the checkout cap).
- Server Actions' Origin check works behind Vercel without `allowedOrigins` (Vercel sets `x-forwarded-host`). Checkout return URLs come from the request Origin, so no app-URL variable exists.
- Copy token on `/check-in` stays visible in production (same string as the QR; useful for a camera-less demo).

## 2. Environment variables on Vercel (Production scope)

| Name | Sensitive | Value source |
|---|---|---|
| `DATABASE_URL` | yes | Neon → Connect → **pooled** connection string |
| `REDIS_URL` | yes | Upstash → database "gym" → `rediss://` URL |
| `GATE_TOKEN_SECRET` | yes | a **new** random value, ≥ 32 chars (do not reuse the local one) |
| `STRIPE_SECRET_KEY` | yes | Stripe test mode → API keys → secret key (`sk_test_…`) |
| `STRIPE_WEBHOOK_SECRET` | yes | the signing secret of the Vercel webhook endpoint (step 7), not `stripe listen` |
| `STRIPE_PRICE_ID` | no | the test-mode one-time Price ID (`price_…`) |
| `GATE_TRUSTED_PROXY_HOPS` | no | `1` |
| `GATE_COOLDOWN_SECONDS` | no | optional, default 300 |
| `DEMO_LOGIN_EMAIL` | no | optional: a seeded MEMBER email, shown publicly on the login page |
| `DEMO_LOGIN_PASSWORD` | no | that member's password. Public, so set both only after step 4 has given the owner a different password |

Do **not** set: `NODE_ENV` (Vercel sets `production`), `VERCEL_ENV` (Vercel sets it), `TEST_DATABASE_URL`, `POSTGRES_*`, `GATE_TOKEN_SECRET_PREVIOUS*` (only during a key rotation), `SEED_*`.

A missing or invalid variable fails the build with the variable **name** only. That is intended.

## 3. Steps, in order

### 1) Merge
`feat/deploy-vercel` → PR into `develop` → CI green → the promote workflow opens `develop` → `main` and auto-merges.

### 2) Neon: copy two URLs
Neon console → project "gym" → **Connect**: copy the string **with** "Connection pooling" (for Vercel) and **without** it (direct: for migrate and seed). Keep them in a password manager, not in a file.

### 3) Migrations from your PC (direct URL)
PowerShell 5.1, in the repo root, with Docker not required. Your local `.env` still has to exist: the other variables are read from it only so the env schema parses. drizzle-kit uses only the database URL.

```powershell
$s = Read-Host "Neon DIRECT url" -AsSecureString
$env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
pnpm db:migrate
Remove-Item Env:DATABASE_URL; Remove-Variable s
```

Why it is safe: `lib/load-dotenv.ts` never overrides a variable that is already set, so the session value wins over `.env`. `-AsSecureString` keeps the URL out of the PSReadLine history file. Typing `$env:DATABASE_URL = "…"` as a command would save it there.

Verify in the Neon SQL editor:
```sql
select count(*) from drizzle.__drizzle_migrations;  -- expect 9 (0000 … 0008)
select table_name from information_schema.tables where table_schema = 'public' order by 1;
```
Running `pnpm db:migrate` again must apply nothing.

### 4) Demo accounts on Neon (direct URL, explicit opt-in)
`pnpm db:seed` refuses any non-local host unless **all three** are set for this session:
- `SEED_REMOTE_HOST`: exactly the host part of the URL (e.g. the `ep-…aws.neon.tech` part, without user, password, port or path). Not secret.
- `SEED_PASSWORD`: the password for the two demo members, ≥ 16 characters, not the local dev password. Never printed.
- `SEED_OWNER_PASSWORD`: the password for the owner (ADMIN), same rules and different from `SEED_PASSWORD`. Keep it private. Never printed.

```powershell
$s = Read-Host "Neon DIRECT url" -AsSecureString
$env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
$env:SEED_REMOTE_HOST = Read-Host "Neon host (ep-...neon.tech)"
$p = Read-Host "Demo member password (16+ chars)" -AsSecureString
$env:SEED_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p))
$o = Read-Host "Owner password (16+ chars, different)" -AsSecureString
$env:SEED_OWNER_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($o))
pnpm db:seed
Remove-Item Env:DATABASE_URL, Env:SEED_REMOTE_HOST, Env:SEED_PASSWORD, Env:SEED_OWNER_PASSWORD; Remove-Variable s, p, o
```

Creates `coach.mona@gym.local` (ADMIN: owner and coach), `nour@gym.local` (active plan), `karim@gym.local` (no plan), 8 classes and 4 bookings. Users are created once: re-running resets the plan, classes and bookings and does **not** change a member's existing password. It **does** set the owner's password to `SEED_OWNER_PASSWORD` and signs the owner out. The site is public, so keep the owner password private.

Still refused even with the opt-in: `NODE_ENV=production`, any `*_test` database, a database matching `TEST_DATABASE_URL`.

### 5) Upstash: URL and one compatibility check
Copy the `rediss://` URL of database "gym". In the Upstash **CLI** tab run:
```
SET gym:smoke 1 PX 60000 NX
PEXPIRE gym:smoke 60000 NX
DEL gym:smoke
```
`PEXPIRE … NX` must not error: the rate limits use it. If it errors, stop: every rate limit would silently fall back (the gate fails open, checkout uses the Postgres cap).

### 6) Vercel: create the project
Add New → Project → import the GitHub repo.
- Framework preset: **Next.js**. Root directory: repo root. Build command: default (`next build`).
- Install command: `pnpm install --frozen-lockfile`. If the build log shows a pnpm other than 12, use `npx pnpm@12.25.1 install --frozen-lockfile`.
- Settings → Build & Deployment → **Node.js Version 24.x**.
- Settings → Functions → **Function Region: Frankfurt (fra1)**.
- Settings → Git → Production Branch **`main`**. Ignored Build Step → Custom:
  `if [ "$VERCEL_GIT_COMMIT_REF" = "main" ]; then exit 1; else exit 0; fi`
  (only `main` builds: env vars are Production-only, so other branches would fail anyway).
- Note the production domain `https://<project>.vercel.app`. The first build fails until all env vars exist. That is expected.

### 7) Stripe (test mode): webhook endpoint
Stripe Dashboard, **test mode / sandbox** → Developers → Webhooks → Add endpoint:
- URL: `https://<project>.vercel.app/api/stripe/webhook`
- Events (exactly these 4): `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`
- Reveal the signing secret → it goes into Vercel as `STRIPE_WEBHOOK_SECRET` only.

Livemode: with `NODE_ENV=production` the route's livemode guard is off by design. Live mode is kept out by `lib/env.ts` (only `sk_test_` keys start the app) and by Stripe itself (a live event is signed with a live endpoint's secret, which this test endpoint never has).

### 8) Vercel: env vars and redeploy
Settings → Environment Variables: add every variable from section 2, scope **Production**, mark the secret ones **Sensitive**. Then Deployments → latest → **Redeploy**.

### 9) Smoke test (below), then check usage after a day
Vercel → Usage; Neon → Monitoring (compute hours, storage); Upstash → Usage (commands; 500K/month free).

## 4. Smoke test on the live URL
- [ ] Build log: Node 24.x, pnpm 12, region fra1, no "Invalid environment".
- [ ] `/staff` without a session → redirect to `/login`. `POST /api/gate/check-in` without a session → 401.
- [ ] Sign in as Mona → `/staff` loads. DevTools → the `session` cookie is `Secure`, `HttpOnly`, `SameSite=Lax`. Sign out works.
- [ ] Nour → `/check-in` shows the QR → Copy token. Mona's scanner → paste → success with Nour's name.
- [ ] The same token again → REPLAYED. A new token from Nour within 5 min → COOLDOWN. (A 403 here would mean an Origin/host problem.)
- [ ] Karim → Get a membership → Stripe test Checkout opens. Pay with Stripe's test card → back on `https://<project>.vercel.app/membership?checkout=success` → the plan shows as active.
- [ ] Stripe → the webhook endpoint → the `checkout.session.completed` delivery shows 200.
- [ ] Stripe → "Send test event" `checkout.session.expired` → not 500.
- [ ] Neon SQL editor: new rows in `payments`, `stripe_events`, `check_ins`.
- [ ] Upstash Data Browser: `gym:ratelimit:*` and `gym:gate-nonce:*` keys exist, so Redis is in use (not silently falling back).
- [ ] Vercel → Logs: no repeating `[redis] connection error`, no stack traces, no URLs or secrets.

## 5. Hobby limits that matter
- Function duration: the slowest path is checkout (Stripe call, 10 s timeout, 1 retry ≈ 20 s worst case), well under the Hobby limit.
- Monthly invocations and active CPU are capped. Check Usage after the smoke test.
- Upstash: about 10–11 commands per gate check-in, 4 per checkout attempt, about 5 per payment webhook or plan change, 0 per page view, 2–3 per new connection. 500K/month ≈ 40K check-ins.
- Neon: the compute scales to zero after inactivity. The first request after that waits for the wake (the 10 s connect timeout covers it).

## 6. Rollback
- App: Vercel → Deployments → a previous production deployment → **Instant Rollback**.
- Database: migrations are forward-only. A rollback of the app must still work with the newer schema. For a bad data change, use Neon's restore (branch from a point in time).
- Rotate a leaked secret: change it in the dashboard where it was issued, update Vercel, redeploy. For `GATE_TOKEN_SECRET` use the rotation pair `GATE_TOKEN_SECRET_PREVIOUS` + `GATE_TOKEN_SECRET_PREVIOUS_UNTIL`.

## 7. Going live (not now)
Live mode is a deliberate code change: relax the `sk_test_` rule in `lib/env.ts`, make the webhook livemode guard compare the event's mode with the key's mode, create a live webhook endpoint, and move off Hobby. Do it on its own feature branch with a security audit.
