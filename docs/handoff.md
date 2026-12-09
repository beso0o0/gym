# Handoff

## Branch
feat/project-guardrails

## Done
- Path-scoped rules in `.claude/rules/`: database, server-actions, route-handlers, auth, redis, env, tests.
- Main-branch protection hook: `.claude/hooks/protect-main.mjs`, registered in `.claude/settings.json` (PreToolUse).
  Blocks edits / commit / merge / rebase / cherry-pick / revert / am / reset --hard on main, pushes to main, and all force pushes. Exits 2.
  Verified this session: 24/24 scripted cases pass; live on Windows, an Edit and `git commit --allow-empty` on main were both blocked.
- `.gitignore`: `!.env.example` so the example file can be committed (`.env`, `.env.local` still ignored, checked with `git check-ignore`).

## Pending
- Owner merges `feat/project-guardrails` and `feat/ci` into main via GitHub PRs.
- Phase 1 (`feat/core-schema-auth`, cut from updated main): docker-compose, `.env.example`, Drizzle schema + migrations, session auth, RBAC/IDOR, Vitest tests.
- Phase 1 decisions (approved by owner):
  - Postgres 17 on 5433, Redis 7 on 6381, both bound to 127.0.0.1 (per CLAUDE.md).
  - Role enum values uppercase: ADMIN, TRAINER, MEMBER.
  - Trainer data access: a trainer sees only members booked into the trainer's own classes. No assignment table yet.
  - `requireRole()` creation approved.
  - pnpm everywhere; `pnpm verify` is the gate.
- Recommended: enable GitHub branch protection on main (the hook is a pattern-based guardrail only).

## Known issues
- `typecheck` and `test` scripts exist only on `feat/ci`, so `pnpm verify` fails on this branch until that is merged.
- Hook limitation: branch is read from the tool's cwd, so `git -C <other-repo> commit` is not caught. If the hook file is missing (e.g. a branch without it), node errors and the call is allowed.
- Node is v25.2.1 locally; CLAUDE.md says 24. Owner chose to leave it.

## Quality gates
- pnpm lint: pass
- pnpm typecheck: MISSING
- pnpm test: MISSING

## Manual test checklist
- [ ] On main, ask Claude to edit any file → blocked with `[protect-main] BLOCKED`.
- [ ] On main, ask Claude to run `git commit --allow-empty -m test` → blocked.
- [ ] On a feat/* branch, ask Claude to push with `--force` → blocked; a normal push → allowed.
- [ ] On a feat/* branch, ask Claude to run `git push origin main` → blocked.
- [ ] Open a file under `db/` (once it exists) → `database.md` rule is loaded.

## Next step
After both PRs are merged: `git checkout main && git pull`, then `git checkout -b feat/core-schema-auth` and start Phase 1 with docker-compose.yml.
