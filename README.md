# Volt Gym: Gym Management System

A web app for one gym to manage memberships, class bookings and door check-in, with separate views for members, trainers and admins.

**Live:** https://gym-nine-phi-61.vercel.app. Try it with either shared demo account:

| Account | Email | Password |
|---|---|---|
| Member | `nour@gym.local` | `VoltGymDemo2026!` |
| Admin | `coach.mona@gym.local` | `VoltGymAdmin2026!` |

- **Member** (Nour) starts each day with an active plan and room for three more bookings.
- **Admin** (Mona) can explore the staff portal and manage members, including new sign-ups.

**Or sign up**, open the Membership page, choose **Get a membership** and pay with Stripe's test card
`4242 4242 4242 4242` (any future date, CVC and postcode). Stripe runs in test mode, so no real money is charged.
If Stripe asks for a phone number, untick "Save my information". Visitors can see names, so register with made-up details.

## What each role can do

**Member** (every new sign-up)
- Buy a 30-day plan, and renew it in its last 3 days or after it expires.
- Browse classes for the next 28 days, then book or cancel. Cancelling closes 2 hours before the class.
- Hold up to 5 upcoming bookings.
- Show a short-lived QR code to check in at the door.

**Trainer**
- See their own classes and the names of the members booked into them.
- Check members in by pasting their code.
- Search any member, and freeze or unfreeze any membership (coaches handle this at the desk).

**Admin**
- Everything on the trainer desk, including coaching their own classes.
- See all members with email and plan.
- Add, renew, freeze and unfreeze plans.
- See paid payments that could not be applied to a membership.

## Engineering decisions

**1. Role and ownership checks live inside the queries** ([lib/data/scopes.ts](lib/data/scopes.ts))
Queries on a user's bookings, memberships and classes put the viewer's scope in the `WHERE` clause.
A row is never fetched first and checked afterwards, so someone else's ID returns "not found".

**2. Booking is idempotent and uses locks** ([lib/data/bookings.ts](lib/data/bookings.ts))
A retried request with the same key gets the first result back instead of booking twice.
Capacity is a count over many rows, so the class row is locked to stop two people taking the last seat.

**3. Sessions are stored as hashes** ([lib/auth/session.ts](lib/auth/session.ts))
The browser holds a random token and the database holds only its SHA-256 hash,
so the sessions table alone is not enough to sign in. Passwords are hashed with argon2id.

**4. QR check-in cannot be replayed** ([lib/gate/token.ts](lib/gate/token.ts), [lib/data/check-ins.ts](lib/data/check-ins.ts))
The code is signed with HMAC and expires after 60 seconds, so it cannot be forged or saved for later.
Each code works once: Redis rejects repeats quickly, and a unique constraint in Postgres is the real guarantee.

**5. Redis rate limits with a plan for when Redis is down** ([lib/redis/rate-limit.ts](lib/redis/rate-limit.ts))
Login, sign-up, booking, checkout and the gate are rate limited, and each fails in the way that suits it.
Login, sign-up and booking count in process memory instead, and checkout counts recent payment rows in Postgres.
The gate allows the scan, because blocking it would lock members out. Postgres still blocks replays.

**6. A payment counts only when the Stripe webhook says so** ([app/api/stripe/webhook/route.ts](app/api/stripe/webhook/route.ts), [lib/payments/webhook.ts](lib/payments/webhook.ts))
Returning from Checkout proves nothing, so the app waits for a signed event from Stripe.
The event ID is saved in the same transaction as the change, so a redelivered event does nothing.

## Stack

| Technology | Used for |
|---|---|
| Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS 4 | Pages, styling, server actions and route handlers |
| PostgreSQL 17 with Drizzle ORM | Data, constraints and migrations |
| Redis 7 | Rate limits, repeated check-in codes and a membership cache |
| Zod | Validating input and environment variables |
| Stripe Checkout (test mode) | Payments, confirmed by a signed webhook |
| Vitest | Tests against a real Postgres and Redis |
| Docker Compose | Postgres and Redis for local development (the app itself runs outside Docker) |
| GitHub Actions | CI and promotion to `main` |
| Vercel, Neon and Upstash | Hosting, hosted Postgres and Redis, and the daily cron job |

## Run it locally

You need Node 24, pnpm 12, Docker and a Stripe test-mode account.
Copy `.env.example` to `.env` and fill in these variables:

- Database: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL`, `TEST_DATABASE_URL`
- Redis: `REDIS_URL`
- Check-in: `GATE_TOKEN_SECRET` (at least 32 characters)
- Stripe: `STRIPE_SECRET_KEY` (test keys only), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` (a one-time price)

Optional settings are explained in [.env.example](.env.example). Then:

```bash
pnpm install
docker compose up -d
pnpm db:migrate && pnpm db:seed
pnpm dev
```

Open http://localhost:3000. `pnpm db:seed` adds demo users and classes.
For payments to activate a plan locally, Stripe events must reach `/api/stripe/webhook`.

## Tests, CI and CD

`pnpm verify` runs lint, typecheck and tests. The last recorded run in [docs/handoff.md](docs/handoff.md)
passed all three, with **279 tests in 29 files**. The tests use a real Postgres and Redis and cover:
- Forbidden roles, access to other users' data, invalid input and unsafe configuration
- Racing for the last seat, repeated requests and repeated check-ins
- Membership and payment state changes (including the Stripe webhook), and rate limits, also with Redis down

**Continuous integration:** [CI](.github/workflows/ci.yml) starts Postgres 17 and Redis 7 containers and runs `pnpm verify`
on pull requests into `develop` and `main`, and on pushes to `develop`.

**Continuous delivery:** work reaches `develop` through a pull request. When CI passes there, a
[second workflow](.github/workflows/promote.yml) opens a pull request to `main` and enables auto-merge.
Vercel builds and deploys `main` only ([vercel.json](vercel.json)).

## Known limits

- There is no screen to create or edit classes. On the live demo, a [daily job](app/api/cron/refresh-demo/route.ts) refills the next 28 days from a fixed weekly template.
- The gate screen has no camera scanner: staff paste the member's code.
- Admins can see payments that were not applied, but cannot resolve them in the app.
