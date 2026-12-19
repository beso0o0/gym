"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { UpcomingClassItem } from "@/lib/data/classes";
import { isClassCovered, type MembershipWindow } from "@/lib/ui/coverage";
import { cairoDateKey, formatDayHeading, formatDayTab, formatDurationMinutes, formatTime } from "@/lib/ui/dates";
import { BookClassButton } from "./BookClassButton";

type ScheduleViewProps = {
  classes: UpcomingClassItem[];
  /** Date ranges of the viewer's active memberships (UI hint only; the server decides). */
  membershipWindows: MembershipWindow[];
};

export function ScheduleView({ classes, membershipWindows }: ScheduleViewProps) {
  const days = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; shortDay: string; dayNum: string; heading: string; items: UpcomingClassItem[] }
    >();
    for (const item of classes) {
      const key = cairoDateKey(item.startsAt);
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(item);
      } else {
        const tab = formatDayTab(item.startsAt);
        groups.set(key, {
          key,
          shortDay: tab.shortDay,
          dayNum: tab.dayNum,
          heading: formatDayHeading(item.startsAt),
          items: [item],
        });
      }
    }
    return [...groups.values()];
  }, [classes]);

  const [selectedKey, setSelectedKey] = useState<string>(() => days[0]?.key ?? "");
  const activeDay = days.find((d) => d.key === selectedKey) ?? days[0];

  if (!activeDay) {
    return (
      <div className="rounded-2xl border border-volt-border bg-volt-surface p-8 text-center">
        <h1 className="font-display text-lg font-semibold text-volt-text">No upcoming classes scheduled</h1>
        <p className="mt-2 text-sm text-volt-muted">Check back soon for new sessions.</p>
      </div>
    );
  }

  const hasNoPlan = membershipWindows.length === 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">CLASS SCHEDULE</p>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">
            {activeDay.heading}
          </h1>
        </div>

        <div
          role="group"
          aria-label="Filter schedule by day"
          className="flex flex-wrap gap-1.5 rounded-2xl border border-volt-border bg-volt-surface p-1.5"
        >
          {days.map((day) => {
            const isSelected = day.key === activeDay.key;
            return (
              <button
                key={day.key}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedKey(day.key)}
                className={`min-h-11 rounded-xl px-3.5 text-sm font-medium transition-colors ${
                  isSelected
                    ? "bg-volt-lime font-semibold text-volt-ink"
                    : "text-volt-muted hover:bg-volt-surface-2 hover:text-volt-text"
                }`}
              >
                {day.shortDay} {day.dayNum}
              </button>
            );
          })}
        </div>
      </div>

      {hasNoPlan && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-2xl border border-volt-border bg-volt-surface p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm text-volt-muted">
            You don&apos;t have an active membership, so you can browse classes but not book them yet.
          </p>
          <Link
            href="/membership"
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-volt-border px-5 text-sm font-semibold text-volt-text transition-colors hover:border-volt-lime hover:text-volt-lime"
          >
            View membership
          </Link>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-volt-border bg-volt-surface">
        <ul className="divide-y divide-volt-border">
          {activeDay.items.map((item) => {
            const isBooked = item.viewerBookingStatus === "booked";
            const isFull = item.bookedCount >= item.capacity;
            const seatsLeft = Math.max(0, item.capacity - item.bookedCount);
            const ratio = Math.min(100, Math.round((item.bookedCount / item.capacity) * 100));
            const seatsText = isFull ? "Class full" : seatsLeft === 1 ? "1 seat left" : `${seatsLeft} seats left`;

            return (
              <li key={item.id} className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-5 sm:items-center">
                  <div className="w-16 shrink-0">
                    <p className="font-display text-base font-bold tabular-nums text-volt-text">
                      {formatTime(item.startsAt)}
                    </p>
                    <p className="text-xs text-volt-muted">{formatDurationMinutes(item.startsAt, item.endsAt)}</p>
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-volt-text">{item.title}</h2>
                    <p className="mt-0.5 text-sm text-volt-muted">Coach {item.trainerName}</p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-6 sm:justify-end">
                  <div className="w-36">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-volt-muted">Booked</span>
                      <span
                        className={`font-semibold tabular-nums ${
                          !isFull && seatsLeft === 1 ? "text-volt-lime" : "text-volt-text"
                        }`}
                      >
                        {item.bookedCount}/{item.capacity}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-volt-surface-2" aria-hidden="true">
                      <div
                        className={`h-full rounded-full ${isFull ? "bg-volt-muted/60" : "bg-volt-lime"}`}
                        style={{ width: `${ratio}%` }}
                      />
                    </div>
                    <span className="sr-only">{seatsText}</span>
                  </div>

                  <BookClassButton
                    classId={item.id}
                    isBooked={isBooked}
                    isFull={isFull}
                    needsMembership={!isClassCovered(membershipWindows, item.startsAt)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <p className="text-xs text-volt-muted">
        Bookings need an active membership on the class date. Free cancellation up to 2 hours before start.
      </p>
    </div>
  );
}
