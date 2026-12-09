---
name: feature-handoff
description: Use after finishing a feature, before switching tasks, or when a session is getting long. Runs the quality gates, writes a manual test checklist, and updates docs/handoff.md so the next session can resume cleanly.
---

# Feature handoff

## 1. Run the quality gates
Run each command separately and capture its real output:

```
pnpm lint
pnpm typecheck
pnpm test
```

- Record each result as `pass`, `fail`, or `MISSING` (script not defined in `package.json`).
- MISSING is never reported as pass. Show the command output in your reply.
- On `fail`, record the first relevant error lines (no secrets, no env values).

## 2. Build a Manual Test checklist for the feature
Include, at minimum:
- [ ] Happy path for each role that should have access (ADMIN, TRAINER, MEMBER as applicable).
- [ ] Forbidden-role attempt: a role without access calls the action/route directly → expect 401/403, no data leaked.
- [ ] IDOR attempt: request another user's record by ID → expect not found/forbidden, no data leaked.
- [ ] Invalid input: malformed, missing, extra (mass-assignment) fields → expect Zod rejection, nothing written.
- [ ] Concurrency, if the feature touches check-in or payment: submit twice in parallel → exactly one effect.

## 3. Update `docs/handoff.md`
Overwrite stale info; do not append history. Keep it under ~60 lines. Use these headings:

```
# Handoff
## Branch
## Done
## Pending
## Known issues
## Quality gates
## Manual test checklist
## Next step
```

- Branch: output of `git branch --show-current`.
- Quality gates: one line per gate with pass / fail / MISSING.
- Next step: one concrete action the next session should start with.

## 4. Rules
- Never include secrets, tokens, connection strings, or `.env*` values.
- Only state what you verified this session. Unverified items go under Pending or Known issues.
- Commit the update: `docs: update handoff`.
