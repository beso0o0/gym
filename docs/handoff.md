# Handoff

## Branch
feat/trainer-freeze (from develop @ 1793825). Commit 01eba7b = trainer freeze/unfreeze + audit trail. The staff-portal change sits on top, uncommitted (moves and deletes are staged by `git mv`/`git rm`). Owner decision: one branch and one PR for both.

## Done
- **Trainer freeze desk (01eba7b):** TRAINER and ADMIN may freeze/unfreeze ANY member (`FREEZE_MANAGER_ROLES`, `canManageFreeze` in `lib/auth/roles.ts`). Each change writes `memberships.frozen_by` and a `membership_events` row in the same transaction. Migration `0008_membership_freeze_audit.sql` (additive). Renew, add plan and payments stay ADMIN-only.
- **One staff portal `/staff`** (owner decision; replaces `/admin` and `/trainer`):
  - Gate `getPortalGate(...STAFF_ROLES)` (TRAINER, ADMIN) in the layout and in each page. `homePathFor`: TRAINER/ADMIN → `/staff`, MEMBER → `/dashboard`.
  - `lib/data/staff.ts` `loadStaffPage(viewer, query)` decides by role, composing the existing functions. ADMIN gets own classes, the admin members table (all actions, "Frozen by") and payments to review. TRAINER gets own classes and the freeze desk (Freeze/Unfreeze only); payments is null. The admin data functions keep their own ADMIN checks.
  - Page order: My classes + rosters, Gate scanner, Members, Payments to review (ADMIN). Sections live in `components/staff/` (MyClassesSection, GateScannerPanel, MembersSection, PaymentsToReview); `MemberRowActions` and `FreezeToggle` are reused.
  - `/staff/classes/[classId]` (moved): own classes only, ADMIN included; another coach's class → 404.
  - `next.config.ts` redirects (307, query kept): `/admin`, `/admin/*`, `/trainer`, `/trainer/*` → `/staff`; `/trainer/classes/:id` → `/staff/classes/:id`. Proxy matcher: `/staff/:path*` replaces `/trainer` and `/admin`. AppShell: one staff nav; the role label ("Owner · Admin" / "Trainer") is chosen in the server layout.
- **An ADMIN can coach:** `listTrainerClasses`/`getTrainerClass` accept TRAINER or ADMIN, still `trainer_id = viewer.id`. `createClass` accepts a TRAINER or ADMIN as the assigned trainer (it used to require TRAINER). No schema change.
- **Seed:** Mona (`coach.mona@gym.local`) is upserted with role ADMIN (only the role is updated on existing DBs; password and classes kept). `admin@gym.local` is no longer seeded. Nour and Karim unchanged. Ran `pnpm db:seed` on the local dev DB: Mona is ADMIN with 8 classes.
- Tests: new `tests/staff-portal.test.ts` (7). Updated `admin-portal`, `trainer-portal`, `proxy` and an `rbac` comment.

## Pending
- Owner: run the manual checklist, review and commit, then open the PR into develop.
- The old `admin@gym.local` row is still in the local dev DB (ADMIN, dev password). Not deleted on purpose (audit/check-in rows may reference it). Delete or demote it by hand if you want it gone.
- No TRAINER account is seeded any more. To check the trainer view by hand, register a user and set `role = 'TRAINER'` in the DB.
- Audit lows: freeze/unfreeze actions return the full membership row to a TRAINER; freeze-desk rows put member user ids in the RSC payload (React keys); a TRAINER can unfreeze an ADMIN's freeze; no rate limit on freeze/unfreeze.
- Medium (earlier): no rate limit on checkout creation. Lows (earlier): flagged paid purchase has no refund/apply action; arbitrary admin plan dates; "Add plan" for a non-today date starts 00:00 UTC; no `volt-warning` token.
- Carried over, not re-verified: one-time `STRIPE_PRICE_ID`; webhook event fields not Zod-parsed, no `livemode` check, Copy token visible in production, Origin check behind a proxy, no rate limit on token minting.

## Known issues
- Approved exceptions (owner decision) to "TRAINER: assigned members only": a TRAINER can freeze/unfreeze and search ANY member (name, state, end date; email searchable, never shown), and scan any member at the gate.
- Plans frozen before 0008 have `frozen_by` NULL (no "Frozen by" shown).
- Re-seeding resets Nour to active but leaves `frozen_at`/`frozen_by`; not visible. A plan Karim bought in a demo is not removed by the seed.
- A tab still open on old `/admin` or `/trainer` sends its Server Actions to a URL that now redirects; reload the page.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (24 files, 216 tests)
- pnpm build: pass (`/staff`, `/staff/classes/[classId]` Partial Prerender; no `/admin` or `/trainer` routes)

## Manual test checklist
- [ ] `pnpm dev`, Incognito per role. coach.mona@gym.local → lands on /staff, label "Owner · Admin".
- [ ] /staff order: My classes (her 8, rosters), Gate scanner, Members (email, plan, Freeze/Unfreeze/Renew/Add plan), Payments to review.
- [ ] Open one of her classes → /staff/classes/<id>. Edit the id to an unknown uuid → 404.
- [ ] Mona freezes Nour → "Frozen by Mona Hassan". Nour's token in the scanner → FROZEN. Unfreeze → fresh token ✓ Nour Adel. Renew Nour → new end date. Add plan for Karim → active.
- [ ] `/admin`, `/admin?q=nour`, `/trainer`, `/trainer/classes/<id>` → redirect to `/staff` (or `/staff/classes/<id>`).
- [ ] TRAINER (hand-made account): /staff shows own classes, scanner, Members with Freeze/Unfreeze only; no email, plan, Renew, Add plan or payments.
- [ ] Forbidden: Nour opens /staff → "another portal" card, no data; signed out → /login. A TRAINER calling renew/create directly → FORBIDDEN, nothing written.
- [ ] Invalid input: `/staff?page=0` or a 101-character `q` → notice and full list.
- [ ] Concurrency: two staff windows click Freeze on Nour at once → one succeeds; one `membership_events` row.

## Next step
Owner: run the manual checklist, review and commit the staff-portal change on `feat/trainer-freeze`, and open one PR into develop. Then decide what to do with the old `admin@gym.local` dev row.
