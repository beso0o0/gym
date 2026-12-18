# PRD — Gym Management System

> Status: draft v0.1 (2026-12-17). Owner: Bassam Ayman.
> Items marked **[CONFIRM]** are assumptions that need a decision before they are treated as scope.

## 1. Summary

A web app for a single gym to manage memberships, a class schedule and class bookings, with separate experiences for admins, trainers and members.

It is also a portfolio project. It should show production habits: real auth, role-based access, data scoping, tests and CI. It should not be a tutorial clone.

## 2. Users and roles

| Role | Who | Main jobs |
|---|---|---|
| `ADMIN` | Gym owner / manager | Manage members, memberships, trainers and the class schedule |
| `TRAINER` | Coach running classes | See their own classes and the members booked into them |
| `MEMBER` | Gym customer | Register, view membership, browse classes, book and cancel |

Roles are stored uppercase. Status enums are lowercase.

## 3. Goals

1. A member can go from registering to a confirmed class booking without help.
2. Nobody can see or change data they do not own (no IDOR).
3. Booking rules are enforced on the server, not only in the UI.
4. `pnpm verify` stays green on every PR. CI is the gate.

## 4. MVP scope

### 4.1 Auth
- Register and log in with email and password (argon2 hashes, session cookie).
- Log out.
- Server-side role check on every protected page and action (`requireRole`).

### 4.2 Memberships
- A member has a membership with a status (lowercase enum, e.g. `active`, `expired`).
- Only a member with an active membership can book classes.
- Admin can create and update memberships. **[CONFIRM]** exact admin flows.

### 4.3 Classes
- Admin creates classes with a trainer, time and capacity. **[CONFIRM]** capacity and recurring classes.
- Members browse upcoming classes.

### 4.4 Bookings
- Members book and cancel classes.
- Booking requests are idempotent (idempotency key), so double submits do not create duplicates.
- Cancellation is allowed only until 2 hours before the class starts.
- Booking is blocked without an active membership.

### 4.5 Trainer view
- A trainer sees only their own classes and only the members booked into them.

### 4.6 Member UI (in progress)
- Pages: login, register, dashboard, classes, bookings, membership.
- Visual direction: "Volt Night" (dark with a lime accent). See `DESIGN_SYSTEM.md`.

## 5. Out of scope for MVP **[CONFIRM]**

- Online payments (memberships are recorded by the admin).
- Email or SMS notifications.
- Native mobile app (the web app must be responsive instead).
- Multiple gym branches.
- Arabic / RTL.

## 6. Next phase: auth hardening

- Rate limits on login and register.
- Prevent overlapping memberships for the same member.
- Fix findings from the earlier code review.

## 7. Definition of done (MVP)

- [ ] Every flow in section 4 works end to end with seeded data.
- [ ] Role and ownership rules are covered by tests.
- [ ] `pnpm verify` passes locally and in CI.
- [ ] Member UI is responsive at mobile and desktop widths.
- [ ] `docs/handoff.md` describes the current state.
- [ ] **[CONFIRM]** Deployed with a public demo URL and demo accounts.

## 8. Open questions

1. Does the admin get a full UI in the MVP, or is seeding enough for now?
2. Class capacity and waitlist: needed now or later?
3. Where will it be deployed, and which managed Postgres and Redis?
