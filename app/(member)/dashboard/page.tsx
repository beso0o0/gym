import Link from "next/link";
import { Suspense } from "react";
import { BookClassButton } from "@/components/BookClassButton";
import { CancelBookingButton } from "@/components/CancelBookingButton";
import { listMemberBookings } from "@/lib/data/bookings";
import { listUpcomingClasses } from "@/lib/data/classes";
import { listMemberships } from "@/lib/data/memberships";
import {
  cairoDateKey,
  daysRemaining,
  formatFullDate,
  formatHeaderDate,
  formatRelativeDay,
  formatTime,
  formatTimeRange,
  getCairoDayBadge,
  getCairoWeekDays,
  getCancellationDeadline,
  isWithinCancellationWindow,
  pickDisplayMembership,
} from "@/lib/ui/dates";
import { getMemberGate } from "@/lib/ui/member-auth";

async function DashboardContent() {
  const gate = await getMemberGate();
  if (gate.status !== "ok") return null;
  const viewer = gate.viewer;

  const [memberships, bookings, classes] = await Promise.all([
    listMemberships(viewer),
    listMemberBookings(viewer),
    listUpcomingClasses(viewer),
  ]);

  const now = new Date();
  const { active: activeMembership, current: displayMembership } = pickDisplayMembership(memberships, now);

  const membershipTotalDays = displayMembership
    ? Math.max(1, Math.ceil((displayMembership.endsAt.getTime() - displayMembership.startsAt.getTime()) / 86_400_000))
    : 30;
  const membershipDaysLeft = displayMembership ? daysRemaining(displayMembership.endsAt, now) : 0;
  const membershipProgress = displayMembership
    ? Math.min(100, Math.max(0, Math.round((membershipDaysLeft / membershipTotalDays) * 100)))
    : 0;

  const upcomingBookings = bookings.filter((b) => b.startsAt.getTime() > now.getTime());
  const nextClass =
    upcomingBookings.find((b) => b.status === "booked" && b.classStatus === "scheduled") ?? null;

  const weekDays = getCairoWeekDays(now);
  const weekKeySet = new Set(weekDays.map((d) => d.key));
  const bookedThisWeek = bookings.filter(
    (b) => b.status === "booked" && weekKeySet.has(cairoDateKey(b.startsAt)),
  );
  const bookedDayKeys = new Set(bookedThisWeek.map((b) => cairoDateKey(b.startsAt)));

  const thisWeekClasses = classes.filter((c) => weekKeySet.has(cairoDateKey(c.startsAt)));
  const openSpots = (thisWeekClasses.length > 0 ? thisWeekClasses : classes).slice(0, 4);
  const firstName = viewer.name.trim().split(/\s+/)[0] || viewer.name;

  return (
    <div className="flex flex-col gap-6">
      {/* Top header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">
            {formatHeaderDate(now)}
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text sm:text-4xl">
            Welcome back, {firstName}
          </h1>
        </div>
        <Link
          href="/classes"
          className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-full bg-volt-lime px-5 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover sm:self-auto"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
            <path strokeLinecap="round" d="M12 5v14M5 12h14" />
          </svg>
          <span>Book a class</span>
        </Link>
      </div>

      {/* Top 3 summary cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Card 1: Membership */}
        <section
          aria-label="Membership summary"
          className="flex flex-col justify-between rounded-2xl border border-volt-border bg-volt-surface p-6"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">MEMBERSHIP</p>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                activeMembership
                  ? "bg-volt-success/15 text-volt-success"
                  : "bg-volt-surface-2 text-volt-muted"
              }`}
            >
              {activeMembership ? "Active" : (displayMembership?.status ?? "None")}
            </span>
          </div>

          {displayMembership ? (
            <>
              <div className="mt-5">
                <p className="font-display text-2xl font-bold capitalize tracking-tight text-volt-text">
                  {displayMembership.plan} plan
                </p>
                <p className="mt-1 text-sm text-volt-muted">
                  Valid until {formatFullDate(displayMembership.endsAt)}
                </p>
              </div>
              <div className="mt-6">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-volt-surface-2">
                  <div
                    className={`h-full rounded-full ${activeMembership ? "bg-volt-lime" : "bg-volt-muted/40"}`}
                    style={{ width: `${activeMembership ? membershipProgress : 0}%` }}
                  />
                </div>
                <p className="mt-2.5 text-xs text-volt-muted">
                  {activeMembership ? `${membershipDaysLeft} days left` : "No active membership coverage"}
                </p>
              </div>
            </>
          ) : (
            <div className="mt-5">
              <p className="font-display text-2xl font-bold tracking-tight text-volt-text">No active plan</p>
              <p className="mt-1 text-sm text-volt-muted">
                An active membership is required before booking classes.
              </p>
              <Link
                href="/membership"
                className="mt-5 inline-flex min-h-11 items-center text-sm font-semibold text-volt-lime hover:underline"
              >
                View membership details
              </Link>
            </div>
          )}
        </section>

        {/* Card 2: Next booked class (Volt Lime feature card) */}
        <section
          aria-label="Next booked class"
          className="flex flex-col justify-between rounded-2xl bg-volt-lime p-6 text-volt-ink"
        >
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#232A10]">NEXT CLASS</p>

          {nextClass ? (
            <>
              <div className="mt-4">
                <h2 className="font-display text-2xl font-bold tracking-tight text-volt-ink">
                  {nextClass.classTitle}
                </h2>
                <p className="mt-1.5 text-sm font-medium text-[#232A10]">
                  {formatRelativeDay(nextClass.startsAt, now)} ·{" "}
                  <span className="tabular-nums">{formatTimeRange(nextClass.startsAt, nextClass.endsAt)}</span>
                </p>
                <p className="mt-0.5 text-sm text-[#232A10]">Coach {nextClass.trainerName}</p>
              </div>

              <div className="mt-5 flex flex-col gap-2">
                <CancelBookingButton bookingId={nextClass.id} variant="lime" />
                <p className="text-xs font-medium text-[#232A10]">
                  {isWithinCancellationWindow(nextClass.startsAt, now)
                    ? `Free cancellation until ${formatTime(getCancellationDeadline(nextClass.startsAt))}`
                    : "Free cancellation window closed (<2h before start)"}
                </p>
              </div>
            </>
          ) : (
            <div className="mt-4 flex flex-col justify-between gap-5">
              <div>
                <h2 className="font-display text-2xl font-bold tracking-tight text-volt-ink">
                  No class booked
                </h2>
                <p className="mt-1.5 text-sm text-[#232A10]">
                  Reserve your next training session from the weekly schedule.
                </p>
              </div>
              <Link
                href="/classes"
                className="inline-flex min-h-11 items-center justify-center self-start rounded-full border border-volt-ink/70 px-5 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-ink hover:text-volt-lime"
              >
                Browse classes
              </Link>
            </div>
          )}
        </section>

        {/* Card 3: This week activity (Sat-Fri in Africa/Cairo) */}
        <section
          aria-label="Weekly booking activity"
          className="flex flex-col justify-between rounded-2xl border border-volt-border bg-volt-surface p-6"
        >
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">THIS WEEK</p>

          <div className="mt-4 flex items-baseline gap-2.5">
            <span className="font-display text-4xl font-bold tracking-tight text-volt-text tabular-nums">
              {bookedThisWeek.length}
            </span>
            <span className="text-sm text-volt-muted">
              {bookedThisWeek.length === 1 ? "class booked" : "classes booked"}
            </span>
          </div>

          <div className="mt-6 grid grid-cols-7 gap-2" aria-label="Saturday to Friday booking days">
            {weekDays.map((day) => {
              const hasBooking = bookedDayKeys.has(day.key);
              return (
                <div key={day.key} className="flex flex-col items-center gap-2">
                  <span className="text-xs font-medium text-volt-muted">{day.letter}</span>
                  <span
                    title={`${day.shortLabel} (${day.key})`}
                    aria-label={`${day.shortLabel}: ${hasBooking ? "booked" : "no booking"}`}
                    className={`h-8 w-full rounded-lg ${
                      hasBooking ? "bg-volt-lime" : "bg-volt-surface-2"
                    }`}
                  />
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Bottom 2-column panels */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Upcoming bookings */}
        <section
          aria-label="Upcoming bookings"
          className="rounded-2xl border border-volt-border bg-volt-surface p-6"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold tracking-tight text-volt-text">
              Upcoming bookings
            </h2>
            <Link
              href="/bookings"
              className="inline-flex min-h-11 items-center text-sm font-medium text-volt-muted hover:text-volt-lime"
            >
              View all
            </Link>
          </div>

          {upcomingBookings.length === 0 ? (
            <p className="mt-6 text-sm text-volt-muted">You have no upcoming bookings yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-volt-border">
              {upcomingBookings.slice(0, 4).map((b) => {
                const badge = getCairoDayBadge(b.startsAt);
                const isBooked = b.status === "booked";
                return (
                  <li key={b.id} className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1">
                    <div className="flex items-center gap-4">
                      <div className="flex w-10 shrink-0 flex-col items-center leading-tight">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-volt-muted">
                          {badge.weekday}
                        </span>
                        <span className="font-display text-lg font-bold text-volt-text tabular-nums">
                          {badge.day}
                        </span>
                      </div>
                      <div>
                        <p className="font-medium text-volt-text">{b.classTitle}</p>
                        <p className="mt-0.5 text-xs text-volt-muted">
                          <span className="tabular-nums">{formatTime(b.startsAt)}</span> · Coach {b.trainerName}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold capitalize ${
                        isBooked
                          ? "bg-volt-success/15 text-volt-success"
                          : "bg-volt-surface-2 text-volt-muted"
                      }`}
                    >
                      {isBooked ? "Booked" : "Cancelled"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Open spots this week */}
        <section
          aria-label="Open spots this week"
          className="rounded-2xl border border-volt-border bg-volt-surface p-6"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold tracking-tight text-volt-text">
              Open spots this week
            </h2>
            <Link
              href="/classes"
              className="inline-flex min-h-11 items-center text-sm font-medium text-volt-muted hover:text-volt-lime"
            >
              Full schedule
            </Link>
          </div>

          {openSpots.length === 0 ? (
            <p className="mt-6 text-sm text-volt-muted">No upcoming classes are currently scheduled.</p>
          ) : (
            <ul className="mt-4 divide-y divide-volt-border">
              {openSpots.map((cls) => {
                const isBooked = cls.viewerBookingStatus === "booked";
                const isFull = cls.bookedCount >= cls.capacity;
                const left = Math.max(0, cls.capacity - cls.bookedCount);
                const pct = Math.min(100, Math.round((cls.bookedCount / cls.capacity) * 100));

                let seatLabel = `${left} of ${cls.capacity} left`;
                if (isFull) seatLabel = "Class full";
                else if (left === 1) seatLabel = "Last seat";

                return (
                  <li key={cls.id} className="flex flex-col gap-3 py-4 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-volt-text">{cls.title}</p>
                      <p className="mt-0.5 text-xs text-volt-muted">
                        {formatRelativeDay(cls.startsAt, now)} ·{" "}
                        <span className="tabular-nums">{formatTime(cls.startsAt)}</span> · Coach {cls.trainerName}
                      </p>
                      <div className="mt-2.5 flex items-center gap-3">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-volt-surface-2">
                          <div
                            className={`h-full rounded-full ${isFull ? "bg-volt-muted/50" : "bg-volt-lime"}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span
                          className={`shrink-0 text-xs font-medium ${
                            left === 1 && !isFull ? "text-volt-lime" : "text-volt-muted"
                          }`}
                        >
                          {seatLabel}
                        </span>
                      </div>
                    </div>

                    <BookClassButton
                      classId={cls.id}
                      isBooked={isBooked}
                      isFull={isFull}
                      compact
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-volt-surface" />}>
      <DashboardContent />
    </Suspense>
  );
}
