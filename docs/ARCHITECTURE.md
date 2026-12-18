# Architecture — Gym Management System

> Status: v0.2 (2026-12-18). Checked against `develop` @ `aa7b086`.
> Things that exist only on `feat/member-ui` (not merged yet) are labelled as such.
> Items marked **[VERIFY]** could not be confirmed from the repository. The reason is given next to each.

## 1. Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16.5 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Package manager | pnpm. Quality gate: `pnpm verify` = `lint` + `typecheck` + `test` |
| Database | PostgreSQL 17 (Docker, `127.0.0.1:5433` locally) |
| ORM | Drizzle (`drizzle-orm` + `postgres` driver), migrations by `drizzle-kit` |
| Redis | Redis 7 is provisioned (Compose on `127.0.0.1:6381`, CI service container, `REDIS_URL` in `.env.example`) but **no code uses it yet**. No Redis client is installed, and `REDIS_URL` is not in the env schema. Reserved for rate limiting in the auth-hardening phase |
| Auth | Own session-cookie auth, argon2id password hashing (`@node-rs/argon2`) |
| Validation | Zod 4 |
| Tests | Vitest, run against a real Postgres test database |
| CI | GitHub Actions: `ci.yml` (Node 24, pnpm 12, runs `pnpm verify`), `promote.yml` |

## 2. Folder structure

```
app/                  Routes (App Router). Only the default Next.js page on develop;
                      member pages are on feat/member-ui
db/schema.ts          All tables, enums and row types
db/index.ts           Drizzle client (one connection pool, max 10)
drizzle/              SQL migrations 0000 to 0003
lib/env.ts            Zod-validated env, parsed at import (DATABASE_URL, NODE_ENV)
lib/action-result.ts  ActionResult type, parseInput, runAction
lib/auth/             index.ts (requireUser, requireRole), roles.ts, session.ts, password.ts
lib/data/             Data-access layer: bookings, classes, memberships, scopes, errors
lib/actions/          Server Actions ("use server"): auth, bookings, classes, memberships
lib/validation/       One file, index.ts: every Zod schema used at the action boundary
tests/                Vitest tests and helpers
docker/postgres/init/ Creates the test database on first volume creation
docs/                 PRD, architecture, design system, handoff
.claude/              Rules, skills, settings and a hook that protects main and develop
```

## 3. Request flow

### Reads
Page (Server Component) → `lib/data/*` → Drizzle → Postgres.

- Every `lib/data` function takes the `viewer` (a `SessionUser`) and puts the ownership rule in the WHERE clause through `classScope`, `bookingScope` or `membershipScope` (`lib/data/scopes.ts`).
- On `feat/member-ui` no page or component imports `db`; they all go through `lib/data`.

### Writes
Client call → Server Action in `lib/actions/*`:
1. `requireRole(...)` or `requireUser()`: reject with `UNAUTHENTICATED` or `FORBIDDEN`.
2. `parseInput(schema, input)` with a Zod `strictObject`: reject with `INVALID_INPUT`. Unknown keys such as `role` or `userId` are rejected, not ignored.
3. A `lib/data` function applies ownership and business rules (see below).
4. The action returns `ActionResult<T>`. It does not redirect and does not call `revalidatePath`. `runAction` turns `AuthError` and `DomainError` into `{ ok: false, error }`, and anything else into `INTERNAL` with no details.

On `feat/member-ui` the client refreshes the page after a result with `router.refresh()`.

Business rules in `lib/data/bookings.ts`:
- **Booking** (`bookClass`) runs in one transaction. It claims the idempotency key, locks the class row `FOR UPDATE`, then checks: class exists, class is `scheduled` and has not started, the member has an `active` membership with `starts_at <= class start < ends_at` (read `FOR SHARE`), no existing booking, capacity. It stores the outcome on the key. Lock order is key, then class, then membership.
- **Cancellation** (`cancelBooking`) is a single scoped `UPDATE`. Members are blocked inside 2 hours before the class (`CANCELLATION_CUTOFF_MS`). Staff (a trainer in their own class, or an admin) are not bound by the cutoff. Cancelling twice returns the already-cancelled booking.
- **Memberships** (`cancelMembership`) only move `active` to `cancelled`, with the status check inside the `UPDATE`.

## 4. Auth and authorization

- Passwords: argon2id (`memoryCost` 19456, `timeCost` 2). Login verifies against a dummy hash when the email is unknown, so timing does not reveal which emails exist.
- Sessions are rows in Postgres (`sessions`), not Redis. The cookie holds a random 32-byte token (`base64url`, 43 characters). Only its SHA-256 hash is stored.
- Cookie `session`: `httpOnly`, `sameSite=lax`, `secure` in production, 30-day lifetime. Expired sessions are deleted when they are read. Login and register delete any previous session before creating a new one.
- Roles: `ADMIN`, `TRAINER`, `MEMBER`. New accounts are always `MEMBER`. The role is never read from input.
- `lib/auth/index.ts` exports `requireUser()` and `requireRole(...roles)`. `hasRole` in `lib/auth/roles.ts` is the one place role values are compared. Code uses the `ROLE` constants, not role strings.
- Current role rules in actions: `bookClass` is MEMBER only. `createClass`, `deleteClass` and `listClassMembers` are TRAINER or ADMIN. `createMembership` is ADMIN only. `cancelMembership` is MEMBER or ADMIN. `getBooking`, `listBookings`, `cancelBooking`, `getMembership` and `listMemberships` use `requireUser()` and rely on the data scopes.
- Data scopes: MEMBER sees their own rows. TRAINER sees classes they own, bookings in those classes, and members with an active booking in those classes. ADMIN sees everything. Out-of-scope IDs return `NOT_FOUND`, the same as missing ones.
- `proxy.ts` (on `feat/member-ui`) only redirects visitors with no well-formed session cookie to `/login`. It is a convenience, not authorization.
- Not built yet: rate limiting on login, register and booking. Overlapping active memberships are not prevented.

## 5. Data model (`db/schema.ts`)

Enums: `role` (`ADMIN`, `TRAINER`, `MEMBER`), `membership_status` (`active`, `expired`, `cancelled`), `booking_status` (`booked`, `cancelled`), `class_status` (`scheduled`, `cancelled`).

| Table | Columns and constraints |
|---|---|
| `users` | `id`, `email` (unique, stored lowercased), `password_hash`, `name`, `role` (default `MEMBER`), `created_at` |
| `sessions` | `id`, `user_id` → users (cascade), `token_hash` (unique), `expires_at`, `created_at` |
| `memberships` | `id`, `user_id` → users, `plan` (free text), `status` (default `active`), `starts_at`, `ends_at`. CHECK `ends_at > starts_at` |
| `gym_classes` | `id`, `trainer_id` → users, `title`, `starts_at`, `ends_at`, `capacity`, `status` (default `scheduled`). CHECK `capacity > 0` and `ends_at > starts_at` |
| `bookings` | `id`, `user_id` → users, `class_id` → gym_classes (cascade), `status` (default `booked`), `created_at`. UNIQUE (`user_id`, `class_id`) |
| `idempotency_keys` | `id`, `user_id` → users (cascade), `key` (uuid), `action`, `request_hash`, `response` (jsonb), `created_at`. UNIQUE (`user_id`, `key`) |

- The idempotency key is not a column on `bookings`. It lives in `idempotency_keys` and is scoped per user.
- A key replayed with a different request (different `request_hash`) returns `CONFLICT`. A stored domain error, such as `CLASS_FULL`, is replayed for that key. A new attempt needs a new key.
- `status` on `memberships` is stored. Nothing flips `active` to `expired` when `ends_at` passes. The booking rule checks the date window as well as the status.
- Known gap: `idempotency_keys` grows without bound. Cleanup is planned for the auth-hardening phase (`docs/handoff.md`).

## 6. Key decisions

| Decision | Why |
|---|---|
| Own auth instead of a provider | To learn and show how sessions, hashing and RBAC actually work |
| Sessions in Postgres, token stored as a hash | A leaked table does not give usable session tokens |
| Drizzle over Prisma | SQL-close, typed, light |
| Server Actions for mutations | One place for auth, validation and rules; no separate API needed |
| Idempotency keys in their own table, claimed in the booking transaction | Double clicks and retries must not create duplicate bookings |
| Row locks (`FOR UPDATE`) on the class row | Concurrent bookings cannot oversell a class |
| Scoped queries in `lib/data` | Prevents IDOR by design, not by remembering to check |
| `strictObject` Zod schemas | Extra fields cannot be mass-assigned |

## 7. Environments and workflow

- Local: `docker compose up -d` starts Postgres and Redis. Secrets live in `.env` and are never committed or printed. Variable names are in `.env.example`: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL`, `TEST_DATABASE_URL`, `REDIS_URL`.
- Tests refuse to run if `TEST_DATABASE_URL` equals `DATABASE_URL`. The test database is created by `docker/postgres/init` only when the Postgres volume is first created.
- Scripts: `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `verify`, `db:generate`, `db:migrate`, `db:studio`.
- Branches: `feat/*` → PR into `develop`, reviewed by the owner → `develop` → `main`.
- CI (`ci.yml`) runs `pnpm verify` on pull requests into `main` or `develop`, and on pushes to `develop`.
- Promotion (`promote.yml`): after CI passes on a push to `develop`, it opens a PR `develop` → `main` and enables auto-merge (merge commit). Only this PR auto-merges.
- **[VERIFY]** Branch protection (PR required on `main`, CI as a required check, no force push). It is configured in GitHub settings, not in the repository, and the `gh` CLI was not available to read it. The local `protect-main` hook in `.claude/` only guards Claude Code sessions.

## 8. Not decided yet

- Production hosting, managed Postgres and managed Redis.
- Rate-limit design for the auth-hardening phase (this is where Redis would first be used).
