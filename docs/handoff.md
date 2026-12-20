# Handoff

## Branch
feat/trainer-freeze (from develop @ 1793825, which includes #13 trainer scanner and #14 membership onboarding). Uncommitted on purpose: the owner reviews and commits.

## Done
- Owner decision: coaches handle freezes at the desk. TRAINER and ADMIN may freeze/unfreeze ANY member's membership. Renew, add plan and payments stay ADMIN-only.
- Role helper `lib/auth/roles.ts`: `FREEZE_MANAGER_ROLES` (TRAINER, ADMIN) and `canManageFreeze()` on top of `hasRole`. `freezeMembership` and `unfreezeMembership` call `requireRole(...FREEZE_MANAGER_ROLES)`; the data layer checks again. `renewMembership` and `createMembership` are unchanged (`requireRole(ROLE.ADMIN)`).
- Audit trail:
  - `memberships.frozen_by` (nullable FK to users) is set on freeze and cleared on unfreeze.
  - `membership_events` (id, membership_id, actor_id, action freeze|unfreeze, created_at) is written in the same transaction as the status change. No transition means no event.
  - The state rules (active → frozen → active, ends_at extended by the frozen time) and the after-commit cache invalidation are unchanged.
- Migration `drizzle/0008_membership_freeze_audit.sql` only adds: an enum, the table, the nullable column, FKs and indexes. No existing data is touched. Applied to the local dev DB.
- `/trainer` keeps My classes and the Gate scanner. New "Members" section:
  - search by name or email with the same `adminMembersQuerySchema` and 25 per page as `/admin`;
  - shows name, state and end date, with Freeze/Unfreeze only (`components/trainer/FreezeToggle.tsx`);
  - email is never returned. Data: `listFreezeDeskMembers` in `lib/data/admin.ts`, which shares `queryMembers` with `listAdminMembers`.
- `/admin` members table shows "Frozen by <name>" under a frozen badge.
- Tests: new `tests/trainer-freeze.test.ts` (12). Updated tests that encoded the old ADMIN-only freeze rule: `membership-freeze`, `trainer-scanner` (now: TRAINER renew is FORBIDDEN), `stripe-webhook` (actor argument), `setup` (TRUNCATE adds `membership_events`).

## Pending
- Owner: run the manual checklist, review and commit, then open the PR into develop.
- Audit lows from this feature (security-audit vs develop: 0 critical/high/medium):
  - freeze/unfreeze actions return the full membership row to a TRAINER (return a minimal shape);
  - `/trainer` row keys put member user ids in the RSC payload;
  - a TRAINER can unfreeze a freeze set by an ADMIN;
  - no rate limit on freeze/unfreeze.
- Medium (earlier): no rate limit on checkout creation; the advisory-lock wait and the Stripe call hold pooled DB connections.
- Lows (earlier): a flagged paid purchase has no refund or apply action; an admin can set arbitrary plan dates; "Add plan" with a date other than today starts at 00:00 UTC; no `volt-warning` token (the scanner uses `amber-*`).
- Carried over, not re-verified: set a one-time `STRIPE_PRICE_ID`; event fields not Zod-parsed, no `livemode` check, Copy token visible in production, the Origin check behind a proxy, no rate limit on token minting.

## Known issues
- Approved exceptions (owner decision) to "TRAINER: assigned members only":
  - a TRAINER can freeze/unfreeze ANY member's membership;
  - a TRAINER can search ANY member by name or email (sees name, state, end date; no email). Email search can confirm that an email belongs to a member (accepted);
  - a TRAINER can scan any member at the gate and sees their end date (phase 3).
- Plans frozen before 0008 have `frozen_by` NULL, so /admin shows no "Frozen by" for them.
- `scripts/seed.ts` resets Nour to active but leaves `frozen_at`/`frozen_by` as they were. This is not visible because the label only shows when frozen. Not fixed (seed is out of scope).
- The gate `endsAt` can be stale for up to 60s if an invalidation was lost while Redis was down (display only).
- Re-running the seed does not remove a plan Karim bought during a demo. Delete it by hand.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (23 files, 208 tests)
- pnpm build: pass (`/trainer` and `/admin` Partial Prerender)

## Manual test checklist
- [ ] `pnpm db:seed`, `pnpm dev`. Use Incognito per role.
- [ ] coach.mona@gym.local → /trainer shows her classes, the Gate scanner and Members.
- [ ] Mona searches "nour" (and part of Nour's email) → one row: name, state, end date, no email. Freeze → state frozen.
- [ ] admin@gym.local → /admin: Nour shows "frozen" and "Frozen by Mona Hassan".
- [ ] As Nour on /check-in, "Copy token" → Mona pastes it in the scanner → FROZEN.
- [ ] Mona unfreezes Nour → end date moved out by the frozen time. Fresh token → ✓ Nour Adel.
- [ ] Mona has no Renew, Add plan or date inputs anywhere on /trainer.
- [ ] Forbidden: Nour opens /trainer → "another portal" card, no data. Nour calling freeze directly → FORBIDDEN, nothing changes.
- [ ] Invalid input: `/trainer?page=0` or a 101-character `q` → notice and full list. Action with `{ membershipId, frozenBy }` → INVALID_INPUT.
- [ ] Concurrency: two staff windows click Freeze on Nour at once → one succeeds, the other "Not allowed in the current state"; one `membership_events` row.

## Next step
Owner: run the manual checklist, review and commit `feat/trainer-freeze`, and open the PR into develop. Then fix this feature's audit lows (minimal action return shape, drop user ids from the trainer rows).
