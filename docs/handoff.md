# Handoff

## Branch
feat/demo-ui (from develop @ 3305cf1). Uncommitted on purpose: the owner reviews and commits.

## Done
- Staff portals:
  - `/trainer` (TRAINER): own classes for the next 28 days plus the 20 most recent past, booked/capacity, roster names only. One query per view.
  - `/trainer/classes/[classId]`: another trainer's class → 404.
  - `/admin` (ADMIN): members table (state, plan, end date; 25 per page; Zod-validated search) with Freeze / Unfreeze / Renew wired to the existing actions. Also a live gate scanner (paste a token → existing `POST /api/gate/check-in`) and a "Payments to review" card.
- Routing:
  - After login, `/` redirects by role (MEMBER `/dashboard`, TRAINER `/trainer`, ADMIN `/admin`), using `lib/ui/portal.ts` (`homePathFor`, `getPortalGate`).
  - The staff placeholder links to the user's own portal. `AppShell` gets a `portal` prop. The proxy matcher adds `/trainer` and `/admin`.
- `/check-in`: a "Copy token" button (the action now also returns the token the QR encodes).
- Stripe renewal (test mode):
  - `/membership` Renew button: one UUID per attempt, reused on retry.
  - Action `startRenewalCheckout` (MEMBER) takes only that key. Membership comes from the session, the price from `STRIPE_PRICE_ID`, and each renewal adds 30 days.
  - Duplicate protection: an advisory lock per (user, key), UNIQUE (user, key), and the Stripe idempotency key `renewal:<user>:<key>`.
- Webhook `POST /api/stripe/webhook`:
  - Verifies the signature over the raw body.
  - Ignores sessions that are not in `payments` (the sandbox is shared).
  - Dedupes on the `stripe_events` PK inside the same transaction, then locks the payment `FOR UPDATE` and extends `ends_at` from max(now, ends_at) once.
  - Frozen or cancelled membership, or an amount mismatch: paid, not applied, `review_reason` set.
  - The cache is invalidated after commit.
- Migration `drizzle/0005_rainy_hercules.sql` (additive): `payment_status` enum, `payments`, `stripe_events`.
- Renewal window (`lib/payments/renewal-window.ts`, `RENEWAL_WINDOW_DAYS = 3`): checkout only in the last 3 days or once expired (`RENEWAL_NOT_OPEN`). The webhook re-checks it at apply time; a second paid renewal is flagged `already_renewed`. One pending checkout per membership (per-user lock + partial unique index; stale past Stripe `expires_at` is closed). /membership shows "Renewal opens on …".
- Migration `drizzle/0006_ambiguous_dragon_lord.sql`: `payments.expires_at` (backfilled created_at + 24h), older duplicate pending rows set to `expired`, partial unique index, `already_renewed` added to the CHECK.
- Unexpected action errors log only the class plus Stripe `type`/`code` (`describeUnexpectedError`).
- Env: `STRIPE_SECRET_KEY` (sk_test_ outside production), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` (price_) are in the Zod schema and `.env.example`. CI has fake values. The new dependency is `stripe` 23.4.0.
- Tests: 163 in 18 files. New files: trainer-portal, admin-portal, payments-checkout and stripe-webhook. Test workers force fake Stripe values, and the Stripe client is a fake (no network).

## Pending
- **Owner: set `STRIPE_PRICE_ID` to a one-time Price ID.** The current `price_` value is a recurring (monthly) price, which Checkout `mode: "payment"` rejects.
- Owner runs `pnpm db:migrate` on the dev DB to apply 0006 (0005 is applied).
- Audit findings to fix:
  - medium: no rate limit or cap on checkout creation, and the transaction holds a DB connection during the Stripe call.
  - lows: event fields not Zod-parsed; no `livemode` check; an event racing the checkout commit is dropped; no upper bound on the renew date; Copy token should be hidden in production.
- Older lows still open: gate data functions take ids; the Origin check behind a proxy; no rate limit on token minting.

## Known issues
- A paid but unapplied renewal (frozen, cancelled, mismatch) is only listed on /admin. There is no refund or apply action yet.
- A TRAINER can scan any member at the gate (documented exception from phase 3).
- Approved scope exceptions: `lib/ui/portal.ts`, plus the `payments.checkout_url` and `review_reason` columns.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (20 files, 175 tests)
- pnpm build: pass, not rerun after the renewal-window change (`/admin`, `/trainer`, `/trainer/classes/[classId]` Partial Prerender; `/api/stripe/webhook` dynamic)
- Latest run used `.env` directly (no override).

## Manual test checklist
- [ ] Set a `price_` ID in `.env`, then run `pnpm db:migrate`, `pnpm db:seed` and `pnpm dev`. Use Incognito per role.
- [ ] Sign in as coach.mona@gym.local → lands on /trainer. Only Mona's classes appear, names only. Open one of Omar's class URLs (or edit the id) → 404.
- [ ] Sign in as admin@gym.local → lands on /admin. Search "nour". Freeze Nour. As Nour on /check-in, "Copy token"; paste it in the scanner → FROZEN. Unfreeze, then paste a fresh token → ✓ Nour Adel. Paste the same token again → REPLAYED.
- [ ] Forbidden role: Nour opens /admin or /trainer → "another portal" card, no data. Mona opens /admin → same. Signed out → /login.
- [ ] Invalid input: `/admin?page=0` or a 101-character `q` → notice, full list. `/trainer/classes/not-a-uuid` → 404.
- [ ] Run `stripe listen --forward-to localhost:3000/api/stripe/webhook`, and make sure `STRIPE_WEBHOOK_SECRET` matches the whsec it prints.
- [ ] As Nour on /membership, double-click "Renew membership" → one Checkout page. Pay with 4242 4242 4242 4242. Stripe shows one payment, and `payments` has one row.
- [ ] Back on /membership: the banner shows, and after refresh `ends_at` is +30 days. The redirect alone changes nothing (check the DB before the webhook arrives).
- [ ] Run `stripe events resend <evt_id>` → 200 and no second extension (`ends_at` unchanged).
- [ ] Freeze Nour, renew and pay → not extended. /admin "Payments to review" lists it as "Membership was frozen".

## Next step
Owner: set a one-time `STRIPE_PRICE_ID`, run `pnpm db:migrate`, run the manual checklist, review and commit `feat/demo-ui`, then open the PR into develop. After that, fix the medium audit finding (rate limit on checkout creation).
