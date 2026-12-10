import Link from "next/link";
import { Suspense } from "react";
import { CancelBookingButton } from "@/components/CancelBookingButton";
import { listMemberBookings } from "@/lib/data/bookings";
import {
  formatDurationMinutes,
  formatRelativeDay,
  formatTime,
  formatTimeRange,
  getCairoDayBadge,
  getCancellationDeadline,
  isWithinCancellationWindow,
} from "@/lib/ui/dates";
import { getMemberGate } from "@/lib/ui/member-auth";

async function BookingsContent() {
  const gate = await getMemberGate();
  if (gate.status !== "ok") return null;

  const bookings = await listMemberBookings(gate.viewer);
  const now = new Date();

  const upcoming = bookings.filter((b) => b.startsAt.getTime() > now.getTime());
  const past = bookings.filter((b) => b.startsAt.getTime() <= now.getTime()).reverse();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">MY BOOKINGS</p>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">
            Reserved sessions
          </h1>
        </div>
        <Link
          href="/classes"
          className="inline-flex min-h-11 items-center justify-center self-start rounded-full bg-volt-lime px-5 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover sm:self-auto"
        >
          Browse schedule
        </Link>
      </div>

      <section
        aria-label="Upcoming bookings"
        className="rounded-2xl border border-volt-border bg-volt-surface p-6"
      >
        <h2 className="font-display text-lg font-bold text-volt-text">Upcoming</h2>

        {upcoming.length === 0 ? (
          <div className="mt-4 flex flex-col items-start gap-3">
            <p className="text-sm text-volt-muted">You have no upcoming class bookings.</p>
            <Link href="/classes" className="inline-flex min-h-11 items-center text-sm font-semibold text-volt-lime hover:underline">
              Find a class to book
            </Link>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-volt-border">
            {upcoming.map((b) => {
              const badge = getCairoDayBadge(b.startsAt);
              const isBooked = b.status === "booked";
              const canCancelFree = isWithinCancellationWindow(b.startsAt, now);

              return (
                <li
                  key={b.id}
                  className="flex flex-col gap-4 py-4 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-4">
                    <div className="flex w-11 shrink-0 flex-col items-center rounded-xl border border-volt-border bg-volt-surface-2 py-2 leading-tight">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-volt-muted">
                        {badge.weekday}
                      </span>
                      <span className="font-display text-lg font-bold text-volt-text tabular-nums">
                        {badge.day}
                      </span>
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="font-display text-base font-semibold text-volt-text">{b.classTitle}</h3>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            isBooked
                              ? "bg-volt-success/15 text-volt-success"
                              : "bg-volt-surface-2 text-volt-muted"
                          }`}
                        >
                          {isBooked ? "Booked" : "Cancelled"}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-volt-muted">
                        {formatRelativeDay(b.startsAt, now)} ·{" "}
                        <span className="tabular-nums">{formatTimeRange(b.startsAt, b.endsAt)}</span> (
                        {formatDurationMinutes(b.startsAt, b.endsAt)}) · Coach {b.trainerName}
                      </p>
                      {isBooked && (
                        <p className="mt-1 text-xs text-volt-muted">
                          {canCancelFree
                            ? `Free cancellation until ${formatTime(getCancellationDeadline(b.startsAt))}`
                            : "Free cancellation closed (within 2 hours of class start)"}
                        </p>
                      )}
                    </div>
                  </div>

                  {isBooked && (
                    <div className="shrink-0">
                      <CancelBookingButton bookingId={b.id} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section
          aria-label="Past bookings"
          className="rounded-2xl border border-volt-border bg-volt-surface p-6"
        >
          <h2 className="font-display text-lg font-bold text-volt-text">Past</h2>
          <ul className="mt-4 divide-y divide-volt-border">
            {past.map((b) => {
              const badge = getCairoDayBadge(b.startsAt);
              return (
                <li key={b.id} className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1">
                  <div className="flex items-center gap-4">
                    <div className="flex w-10 shrink-0 flex-col items-center leading-tight">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-volt-muted">
                        {badge.weekday}
                      </span>
                      <span className="font-display text-base font-bold text-volt-muted tabular-nums">
                        {badge.day}
                      </span>
                    </div>
                    <div>
                      <p className="font-medium text-volt-text">{b.classTitle}</p>
                      <p className="mt-0.5 text-xs text-volt-muted">
                        <span className="tabular-nums">{formatTimeRange(b.startsAt, b.endsAt)}</span> · Coach{" "}
                        {b.trainerName}
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full bg-volt-surface-2 px-3 py-1 text-xs font-medium capitalize text-volt-muted">
                    {b.status}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function BookingsPage() {
  return (
    <Suspense fallback={<div className="h-80 animate-pulse rounded-2xl bg-volt-surface" />}>
      <BookingsContent />
    </Suspense>
  );
}
