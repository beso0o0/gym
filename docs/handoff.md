# Handoff

## Branch
feat/membership-onboarding (from develop @ b71d773). Uncommitted on purpose: the owner reviews and commits.
`feat/trainer-scanner` is committed locally (1a62b54), not pushed. Both branches change this file: resolve the conflict at merge time.

## Done
- **One current plan per user, enforced by the DB:** partial unique index `memberships_one_current_per_user` (status active or frozen).
  - Expiry is still derived from the date. `startMembershipInTx` (in `lib/data/memberships.ts`) is the only way to start a plan:
    - per-user advisory lock,
    - lapsed `active` rows set to `expired`,
    - `INSERT ... ON CONFLICT DO NOTHING` (null means the user already has a plan).
- **Member purchase:** `/membership` shows "Get a membership" when there is no plan or the latest one was cancelled.
  - Action `startPurchaseCheckout` (MEMBER) takes `{ idempotencyKey }` only.
  - It reuses the checkout core (`openCheckout`): same lock, price and replay logic. The Stripe key is `purchase:<user>:<key>`. One pending purchase per user (partial unique index).
  - The rule lives in `lib/payments/purchase-rule.ts`: no frozen or non-lapsed active plan, and the latest plan is none or cancelled. Expired members renew instead.
- **Webhook:** a `purchase` creates the plan (monthly, now + `period_days`) in the transaction that marks it paid.
  - If a plan already exists, the payment is flagged `already_has_membership`.
  - A renewal on an old plan while another plan is current is also flagged (no unique-violation 500 loop).
  - The cache is invalidated after commit.
- **Admin "Add plan"** (states none, cancelled, expired) uses the existing `createMembership`.
  - CONFLICT → "already has an active or frozen plan". `renewMembership` maps 23505 to CONFLICT.
  - /admin labels `already_has_membership` in "Payments to review".
- Migration `drizzle/0007_elite_korg.sql` (applied on dev): `payment_kind` enum, `payments.kind` (default 'renewal'), `membership_id` nullable plus a CHECK requiring it for renewals, review-reason CHECK plus the new reason, and two partial unique indexes. No UPDATE or DELETE.
- Seed: Karim's 2 bookings moved to Nour. Karim has no plan and no bookings.
- `RenewButton` became `CheckoutButton kind="renewal" | "purchase"`.
- Tests: new `membership-onboarding.test.ts` (16 tests). `membership-freeze.test.ts`: the frozen fixture now has its own member, since one user can no longer hold active + frozen. Renewal and webhook tests are unchanged.

## Pending
- Owner: run the manual checklist, review, commit, then open the PR into develop.
- Medium (existing, now affects purchase too): no rate limit on checkout creation; the advisory-lock wait and the Stripe call hold pooled DB connections.
- Lows: a flagged paid purchase has no refund or apply action; an admin can set arbitrary plan dates (a future-dated plan blocks purchase).
- "Add plan" with a picked date other than today starts at 00:00 UTC (02:00 Cairo).
- Carried over, not re-verified: a one-time `STRIPE_PRICE_ID`; older lows (event fields not Zod-parsed, no `livemode` check, Copy token in production, Origin check behind a proxy, token-minting rate limit).

## Known issues
- A TRAINER can scan any member at the gate (documented exception).
- Re-running the seed does not remove a plan Karim bought during a demo (the seed only touches fixed ids). Delete it by hand to replay the onboarding demo.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (21 files, 191 tests)
- pnpm build: pass (`/membership` and `/admin` Partial Prerender)

## Manual test checklist
- [ ] `pnpm db:seed`, `pnpm dev`, and `stripe listen --forward-to localhost:3000/api/stripe/webhook` (its whsec must match `STRIPE_WEBHOOK_SECRET`). Use Incognito per role.
- [ ] Karim: /membership shows "Get a membership". Double-click it → one Checkout page. Pay with 4242 4242 4242 4242. After the webhook, refresh → active, 30 days. Book a class → booked.
- [ ] Karim back on /membership → no purchase button; Renew is disabled until the window opens.
- [ ] Register a new member. As admin, search them → state "none" → "Add plan" (today) → active, 30 days.
- [ ] Admin clicks "Add plan" again on that row via a stale page, or on Nour (active) → "This member already has an active or frozen plan." Nothing created.
- [ ] Forbidden: as Mona or Nour, call `createMembership` or `startPurchaseCheckout` → FORBIDDEN. Nour (active) gets no purchase button and the action returns INVALID_STATE.
- [ ] Conflict: Karim opens a checkout, the admin then adds him a plan, Karim pays → no second plan. /admin "Payments to review" shows "Member already had a plan".
- [ ] Seed: Karim has 0 bookings; Nour has 4, and Boxing Basics is full.

## Next step
Owner: run the manual checklist above with `stripe listen`, review and commit `feat/membership-onboarding`, then open the PR into develop. After that, add the checkout rate limit (the medium finding).
