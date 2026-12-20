# Handoff

## Branch
feat/membership-onboarding: membership onboarding committed as d036a1d (from develop @ b71d773).
`origin/develop` (160ab43) is merged in. It brings the trainer gate scanner (PR #13, 1a62b54).
The only conflict was `docs/handoff.md`, resolved by hand. The merge is staged and not committed on purpose: the owner reviews and commits.

## Done

### Membership onboarding (this branch)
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

### Trainer gate scanner (merged from develop, PR #13)
- `/trainer` has a "Gate scanner" panel. It comes first on mobile and sits in the right column on xl.
  - It reuses the one scanner component, moved to `components/gate/GateScanner.tsx`. `/admin` only changed its import.
  - There is still one fetch, to the existing `POST /api/gate/check-in`. No gate logic in the UI.
- Successful scan response: `{ ok: true, member: { name }, membership: { endsAt } }`, with `endsAt` as an ISO string.
  - Before: `{ ok: true, member: { name } }`.
  - `endsAt` comes from the membership state the gate already loads (cache, then Postgres). No extra query.
  - The cache already stored `endsAt`, so the cache type, TTL and generation counter are unchanged.
- Error responses are unchanged: `{ ok: false, error }` only.
- Scanner UI on both portals shows "✓ Name — valid until Feb 18, 2027 (32 days left)".
  - Days left = ceil of 24-hour periods.
  - Warning style plus a "Renewal due soon" line when `ends_at - now <= RENEWAL_WINDOW_DAYS` days, the same comparison as `renewalWindow()`.
  - The client parses the response with `gateResultSchema`.
- Trainers stay read-only: `/trainer` renders no Freeze, Unfreeze, Renew or Add plan. The actions remain `requireRole(ADMIN)`, untouched.
- Tests: new `tests/trainer-scanner.test.ts`:
  - TRAINER and ADMIN success shape.
  - All 7 gate errors carry no name or date.
  - Same `endsAt` from Postgres, the cache hit, and Redis down.
  - Freeze makes the next scan FROZEN immediately.
  - TRAINER freeze, unfreeze and renew are FORBIDDEN, with the DB and the gate view unchanged.
  - Updated the shape assertions in `gate-check-in` and `gate-redis`.
  - Mutation-checked: reverting the response line fails 4 of the 5 new tests.

## Pending
- Owner: run the combined manual checklist, review and commit the merge, then open the PR into develop.
- Medium (existing audit finding, now affects purchase too): no rate limit on checkout creation; the advisory-lock wait and the Stripe call hold pooled DB connections.
- Lows: a flagged paid purchase has no refund or apply action; an admin can set arbitrary plan dates (a future-dated plan blocks purchase).
- "Add plan" with a picked date other than today starts at 00:00 UTC (02:00 Cairo).
- No warning color token exists (`docs/DESIGN_SYSTEM.md`: "no warning color yet"). The scanner uses Tailwind `amber-*` locally. Adding a `volt-warning` token needs `globals.css` and the design doc.
- `pnpm build` was not run on the merged tree (see Quality gates).
- Carried over, not re-verified:
  - Set a one-time `STRIPE_PRICE_ID`.
  - Older lows: event fields not Zod-parsed, no `livemode` check, Copy token visible in production, the Origin check behind a proxy, no rate limit on token minting.

## Known issues
- A TRAINER can scan any member at the gate (documented phase-3 exception), and now also sees that member's end date.
- The `endsAt` shown can be stale by milliseconds (concurrent renew or freeze), or for up to 60s if an invalidation was lost while Redis was down. Display only; the access decision is unchanged.
- Days left counts 24-hour periods. The member dashboard counts Cairo calendar days, so the two can differ by 1 near midnight.
- Re-running the seed does not remove a plan Karim bought during a demo (the seed only touches fixed ids). Delete it by hand to replay the onboarding demo.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
Merged tree (`pnpm verify` = lint + typecheck + test):
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (22 files, 196 tests)
- pnpm build: not run on the merged tree. Before the merge it passed on each branch:
  - membership-onboarding: `/membership` and `/admin` Partial Prerender.
  - trainer-scanner: `/trainer` and `/admin` Partial Prerender, `/api/gate/check-in` dynamic.

## Manual test checklist
Setup
- [ ] `pnpm db:seed`, `pnpm dev`, and `stripe listen --forward-to localhost:3000/api/stripe/webhook` (its whsec must match `STRIPE_WEBHOOK_SECRET`). Use one Incognito window per role.
- [ ] Seed: Karim has no plan and 0 bookings; Nour has 4, and Boxing Basics is full.

Membership onboarding
- [ ] Karim: /membership shows "Get a membership". Double-click it → one Checkout page. Pay with 4242 4242 4242 4242. After the webhook, refresh → active, 30 days. Book a class → booked.
- [ ] Karim back on /membership → no purchase button; Renew is disabled until the window opens.
- [ ] Register a new member. As admin, search them → state "none" → "Add plan" (today) → active, 30 days.
- [ ] Admin clicks "Add plan" again on that row via a stale page, or on Nour (active) → "This member already has an active or frozen plan." Nothing created.
- [ ] Conflict: Karim opens a checkout, the admin then adds him a plan, Karim pays → no second plan. /admin "Payments to review" shows "Member already had a plan".

Trainer gate scanner
- [ ] As Nour on /check-in, "Copy token". As coach.mona on /trainer, paste it → "✓ Nour Adel — valid until <date> (N days left)".
- [ ] Paste the same token again → "Code already used (REPLAYED)", with no name or date.
- [ ] As admin on /admin, freeze Nour. Mona pastes a fresh token → "Membership frozen (FROZEN)", with no name or date. Unfreeze, and a fresh token is accepted.
- [ ] /trainer shows no Freeze, Unfreeze, Renew or Add plan controls and no member table. The admin scanner shows the same success line.
- [ ] A member whose plan ends in 3 days or fewer → amber style plus "Renewal due soon". More than 3 days → green.

Both features together
- [ ] After Karim's purchase above: Karim copies a token, Mona scans it → accepted, "valid until" about 30 days out (the gate sees the new plan; no stale "no membership").
- [ ] The new member given a plan by "Add plan" → a scan is accepted with that plan's end date.
- [ ] Before any plan: if /check-in gives Karim a token at all, scanning it is rejected with no name or date.

Authorization, validation, concurrency
- [ ] Forbidden: as Mona or Nour, call `createMembership` or `startPurchaseCheckout` → FORBIDDEN. Nour (active) gets no purchase button and the action returns INVALID_STATE.
- [ ] Forbidden: Nour POSTs to `/api/gate/check-in` → 403 FORBIDDEN. Signed out → 401. Nour opens /trainer → "another portal" card.
- [ ] Invalid input: garbage token → INVALID_TOKEN. An extra body field or non-JSON → 400. Nothing recorded.
- [ ] Concurrency: two staff scan the same member at once → one check-in, one COOLDOWN or REPLAYED.

## Next step
Owner: run the combined manual checklist above with `stripe listen`, review and commit the merge on `feat/membership-onboarding`, then open the PR into develop. After that, add the checkout rate limit (the medium finding).
