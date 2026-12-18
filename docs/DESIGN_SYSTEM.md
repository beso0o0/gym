# Design System — "Volt Night"

> Status: v0.2 (2026-12-18). Tokens and components below are read from `feat/member-ui` @ `80a3921`.
> **That branch is not merged into `develop` yet.** On `develop`, `app/globals.css` is still the create-next-app default. When `feat/member-ui` merges, this file describes the code as it stands.
> Direction: dark UI with one lime accent. Calm surfaces, with lime used where the user should act or look.

## 1. Principles

1. **One accent.** Lime is for the primary action, the active state and key numbers. The one large lime surface is the "Next booked class" card on the dashboard.
2. **Contrast first.** Body text should meet WCAG AA (4.5:1) on every surface. Not yet measured. **[VERIFY]** run a contrast check on `volt-muted` text on `volt-surface` and `volt-surface-2`.
3. **Status is never color alone.** Badges always carry a text label.
4. **Mobile first.** Members mostly book from their phones. Touch targets are at least 44 px (`min-h-11`).

## 2. Color tokens

Defined in `app/globals.css` under `@theme inline`. Tailwind 4 reads them from CSS, so there is no `tailwind.config` file. Each token becomes a utility such as `bg-volt-surface` or `text-volt-muted`. Components do not use raw hex values.

| Token | Value | Use |
|---|---|---|
| `--color-volt-bg` | `#0D0F0E` | App background, input background |
| `--color-volt-surface` | `#141716` | Cards, panels |
| `--color-volt-surface-2` | `#1B1F1D` | Active nav item, nested panels, progress track, muted badge |
| `--color-volt-border` | `#262B28` | Dividers, card and input borders |
| `--color-volt-text` | `#F3F5F4` | Primary text |
| `--color-volt-muted` | `#9CA6A0` | Secondary text, labels |
| `--color-volt-lime` | `#CFFF4A` | Primary buttons, active nav icon, focus ring, links |
| `--color-volt-lime-hover` | `#DCF878` | Hover on lime buttons |
| `--color-volt-ink` | `#0D0F0E` | Text and icons on lime |
| `--color-volt-success` | `#4ADE80` | Upcoming booking, "Booked" |
| `--color-volt-danger` | `#F87171` | "Class cancelled", form errors |

- There is **no warning color** yet (the draft proposed one for "expiring soon" and "near capacity"). A full class uses `volt-muted` instead.
- Tints use opacity on the token, for example `bg-volt-success/15` and `border-volt-danger/40`.

## 3. Typography

Loaded with `next/font/google` in `app/layout.tsx`:

| Role | Font | Token / class |
|---|---|---|
| Body and UI | Inter | `--font-sans` (`font-sans`) |
| Headings, stat numbers, brand | Space Grotesk | `--font-display` (`font-display`) |

- Common sizes: `text-xs`, `text-sm` (most UI), `text-base`, `text-lg`, `text-2xl`, `text-3xl`, `text-4xl`. Page titles are `font-display text-3xl font-bold`.
- Numbers in stats and times use `tabular-nums`.
- The brand name comes from `lib/ui/brand.ts` (`BRAND_NAME`, currently "Volt Gym"). Change it in that one place.

## 4. Spacing, radius, elevation

- Spacing: Tailwind scale. Cards use `p-5` to `p-8`, page padding is `px-4` on mobile and `sm:px-8` from the `sm` breakpoint.
- Radius: `rounded-full` for buttons, badges and avatars. `rounded-xl` for inputs, nav items and nested panels. `rounded-2xl` for cards.
- Elevation: borders (`border-volt-border`), no shadows.
- Layout: a fixed sidebar from `lg` up, a top bar with a slide-down menu below `lg`. Content is capped at `max-w-6xl`.
- Dates and times are formatted in `Africa/Cairo` (`lib/ui/dates.ts`).

## 5. Components

| Component | What exists |
|---|---|
| Button (primary) | Lime pill, `text-volt-ink`, hover `volt-lime-hover`, `disabled:opacity-60`, `aria-busy` while pending |
| Button (secondary) | Pill with `border-volt-border`, hover turns border and text lime |
| Button (cancel) | `CancelBookingButton`, bordered pill. Takes a `variant`; the "lime" variant is for use on the lime card |
| Input | `min-h-11`, `rounded-xl`, `border-volt-border`, `bg-volt-bg`. Focus changes the border to lime. Labels are visible |
| Form error | `role="alert"`, danger border and tinted background, inline above the submit button |
| Card | `rounded-2xl border border-volt-border bg-volt-surface` |
| `StatusBadge` | Pill with a text label and one of three tones: `success`, `muted`, `danger` |
| Booking badge | `bookingBadge()` in `lib/ui/booking-status.ts`: "Cancelled" (muted), "Class cancelled" (danger), "Booked" (success if upcoming, muted if it already started) |
| Membership badge | Capitalised membership status (Active, Expired, Cancelled) |
| Schedule | `ScheduleView`: day filter (`aria-pressed` buttons), list rows with time, title, spots left and a progress bar |
| Book button | `BookClassButton`: states Book, Booking..., Booked, Full (disabled), Membership needed (link to `/membership`) |
| Empty state | A card with a heading and one action |
| App shell | `AppShell`: nav with four items, user footer, logout, skip-to-content link |

Not built: a data table, toasts, a warning badge. Action results show inline (`role="alert"`) next to the control.

## 6. Page inventory (member)

| Page | Route | What it shows |
|---|---|---|
| Login / Register | `/login`, `/register` | Form, inline errors, link to the other page |
| Dashboard | `/dashboard` | Membership summary with days left, next booked class, weekly booking activity, link to classes |
| Class schedule | `/classes` | Upcoming classes, day filter, spots left, book button. A class not covered by an active membership shows "Membership needed" |
| My bookings | `/bookings` | Upcoming and past bookings. A booked class shows "Free cancellation until ..." or, inside the cutoff, "Free cancellation closed (within 2 hours of class start)" |
| Membership | `/membership` | Current plan, status, dates, progress, plan history, and a no-membership state |

These disabled states are hints. The server decides (`lib/data/bookings.ts`).

## 7. Accessibility

- Visible focus: `:focus-visible` shows a 2 px lime outline with 2 px offset on every element. Inputs also change border color on focus.
- Every input has a label. Icon-only buttons (menu toggle) have an `aria-label`. Decorative icons are `aria-hidden`.
- Nav marks the current page with `aria-current="page"`. The mobile menu button uses `aria-expanded`.
- A "Skip to content" link is the first focusable element in the shell.
- Disabled or unavailable actions say why in text, not only by greying out.
