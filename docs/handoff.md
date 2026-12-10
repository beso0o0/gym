# Handoff

## Branch
chore/develop-workflow (PR into develop)

## Done
- Phase 1 (merged): Postgres 17/5433 + Redis 7/6381 compose, Drizzle schema + `drizzle/0000_init.sql`, session auth (argon2id, hashed tokens, rotation), `requireRole()`/`hasRole()`, scoped data access (out of scope means NOT_FOUND), booking lock + UNIQUE backstop, 44 Vitest tests.
- Branch flow: `feat/*` from `develop` → PR into `develop` → CI on the push to `develop` → `promote.yml` opens PR `develop` → `main` and runs `gh pr merge --auto --merge`.
- `ci.yml`: runs on pull_request to main/develop and on push to develop; job name `lint, typecheck, test` unchanged; concurrency group falls back to `github.ref` for push runs.
- `promote.yml`: workflow_run of CI (completed; head_branch develop, event push, conclusion success). Token from `actions/create-github-app-token` (secrets PROMOTE_APP_ID, PROMOTE_APP_PRIVATE_KEY), scoped to this repo, contents + pull-requests write. Skips if develop is not ahead of main; reuses an open PR. App token, not GITHUB_TOKEN, because PRs opened by GITHUB_TOKEN get approval-held pull_request runs.
- `protect-main` hook now also protects `develop` (edits, commit/merge/rebase/cherry-pick/revert/am/reset --hard, pushes to or while on it). 16/16 scripted cases plus live tests on develop.

## Pending
- Required GitHub settings (owner): see "GitHub settings" below. promote.yml is not yet observed running.
- Decisions in effect: uppercase roles, lowercase status enums; trainers see only members booked into their own classes; `requireRole()` approved; pnpm + `pnpm verify` gate.
- `feat/auth-hardening` (security audit findings, not started):
  - medium: rate limit `login` (per IP + per email) and `register` (per IP) via Redis.
  - medium: prevent overlapping active memberships per user.
  - low: trainer access via old bookings never expires (owner decision); `listClassMembers` returns emails; `requireRole(...)` instead of `requireUser()` in booking/membership read+cancel; `EMAIL_TAKEN` enumeration; unique `lower(email)`; expired-session cleanup; `__Host-` cookie prefix; future `startsAt` in `createClass`; paginate list actions; optional split of `lib/env.ts`.
- No UI pages yet.

## GitHub settings
- Default branch: `develop` (done by owner).
- GitHub App installed on this repo only, Contents RW + Pull requests RW; secrets PROMOTE_APP_ID, PROMOTE_APP_PRIVATE_KEY (done by owner).
- Settings → General → Pull Requests: Allow auto-merge ON; Allow merge commits ON.
- Rule on `main`: require PR; require status check `lint, typecheck, test` (GitHub Actions); "Require branches to be up to date" OFF (promotion merge commits leave develop behind main); required approvals 0 for hands-off promotion.
- Rule on `develop`: require PR; require status check `lint, typecheck, test`; block force pushes and deletion.
- Do not give the App bypass rights on these rules.

## Known issues
- `gh pr merge --auto` merges immediately if the PR is already mergeable (gh drops `--auto` when the state is CLEAN). Merge still happens only with checks green.
- Vite warns "ESM syntax in a file loaded as CommonJS" for vitest.config.ts. Warning only.
- vitest@5.1.2 engines exclude local Node 25.2.1 (owner keeps it). CI uses Node 24.
- Postgres init script runs only on first volume creation; create `gym_test` manually if missing.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: pass
- pnpm test: pass (5 files, 44 tests)

## Manual test checklist
- [ ] Merge this PR into develop: CI runs on the push; Promote run opens "Promote develop to main" with auto-merge on.
- [ ] Promotion PR's `lint, typecheck, test` runs without an approval prompt, then the PR merges with a merge commit.
- [ ] Re-run Promote with develop not ahead of main: logs "nothing to promote", no PR.
- [ ] Push a second commit to develop while the promotion PR is open: no duplicate PR.
- [ ] A failing CI on develop: Promote job is skipped.

## Next step
Turn on the GitHub settings above, merge this PR into develop, and watch the first Promote run; then branch `feat/auth-hardening` from develop and start with login rate limiting.
