# Handoff

## Branch
feat/trainer-scanner (from develop @ b71d773). Uncommitted on purpose: the owner reviews and commits.

## Done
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
- Trainers stay read-only: `/trainer` renders no Freeze, Unfreeze or Renew. The actions remain `requireRole(ADMIN)`, untouched.
- Tests: new `tests/trainer-scanner.test.ts`:
  - TRAINER and ADMIN success shape.
  - All 7 gate errors carry no name or date.
  - Same `endsAt` from Postgres, the cache hit, and Redis down.
  - Freeze makes the next scan FROZEN immediately.
  - TRAINER freeze, unfreeze and renew are FORBIDDEN, with the DB and the gate view unchanged.
  - Updated the shape assertions in `gate-check-in` and `gate-redis`.
  - Mutation-checked: reverting the response line fails 4 of the 5 new tests.

## Pending
- Owner: review and commit, then open the PR into develop.
- Not done this session: a manual browser check of /trainer and /admin.
- No warning color token exists (`docs/DESIGN_SYSTEM.md`: "no warning color yet"). The scanner uses Tailwind `amber-*` locally. Adding a `volt-warning` token needs `globals.css` and the design doc, both outside this task.
- Carried over, not re-verified this session:
  - Set a one-time `STRIPE_PRICE_ID`; apply migration 0006 on the dev DB.
  - Medium audit finding: rate limit or cap on checkout creation.
  - Older lows: event fields not Zod-parsed, no `livemode` check, Copy token visible in production, the Origin check behind a proxy, no rate limit on token minting.

## Known issues
- A TRAINER can scan any member at the gate (documented phase-3 exception), and now also sees that member's end date.
- The `endsAt` shown can be stale by milliseconds (concurrent renew or freeze), or for up to 60s if an invalidation was lost while Redis was down. Display only; the access decision is unchanged.
- Days left counts 24-hour periods. The member dashboard counts Cairo calendar days, so the two can differ by 1 near midnight.
- Git Bash: prefix `git show <rev>:path` with `MSYS_NO_PATHCONV=1`.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (21 files, 180 tests)
- pnpm build: pass (`/trainer` and `/admin` Partial Prerender, `/api/gate/check-in` dynamic)

## Manual test checklist
- [ ] `pnpm db:seed`, `pnpm dev`. Use one Incognito window per role.
- [ ] As Nour on /check-in, "Copy token". As coach.mona on /trainer, paste it → "✓ Nour Adel — valid until <date> (N days left)".
- [ ] Paste the same token again → "Code already used (REPLAYED)", with no name or date.
- [ ] As admin on /admin, freeze Nour. Mona pastes a fresh token → "Membership frozen (FROZEN)", with no name or date. Unfreeze, and a fresh token is accepted.
- [ ] /trainer shows no Freeze, Unfreeze or Renew controls or member table. The admin scanner shows the same success line.
- [ ] A member whose plan ends in 3 days or fewer → amber style plus "Renewal due soon". More than 3 days → green.
- [ ] Forbidden role: Nour POSTs to `/api/gate/check-in` → 403 FORBIDDEN. Signed out → 401. Nour opens /trainer → "another portal" card.
- [ ] Invalid input: garbage token → INVALID_TOKEN. An extra body field or non-JSON → 400. Nothing recorded.
- [ ] Concurrency: two staff scan the same member at once → one check-in, one COOLDOWN or REPLAYED.

## Next step
Owner: run the manual checklist above, review and commit `feat/trainer-scanner`, then open the PR into develop.
