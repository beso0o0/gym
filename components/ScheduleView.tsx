"use client";

import { useMemo, useState } from "react";
import type { UpcomingClassItem } from "@/lib/data/classes";
import {
  cairoDateKey,
  formatDayHeading,
  formatDayTab,
  formatDurationMinutes,
  formatTime,
  getCancellationDeadline,
} from "@/lib/ui/dates";
import { BookClassButton } from "./BookClassButton";

type ScheduleViewProps = {
  classes: UpcomingClassItem[];
  activePlanName: string | null;
};

function SeatDotMatrix({ bookedCount, capacity }: { bookedCount: number; capacity: number }) {
  const maxDots = Math.min(capacity, 24);
  const filledDots = Math.round((Math.min(bookedCount, capacity) / capacity) * maxDots);

  return (
    <div className="flex flex-wrap gap-1.5" aria-hidden="true">
      {Array.from({ length: maxDots }, (_, index) => {
        const isTaken = index < filledDots;
        return (
          <span
            key={index}
            className={`h-4 w-4 rounded-full border ${
              isTaken
                ? "border-volt-border bg-volt-surface-2"
                : "border-volt-lime bg-volt-lime"
            }`}
          />
        );
      })}
    </div>
  );
}

export function ScheduleView({ classes, activePlanName }: ScheduleViewProps) {
  const days = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        shortDay: string;
        dayNum: string;
        heading: string;
        items: UpcomingClassItem[];
      }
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

  // Feature a bookable class on the active day (preferring the tightest remaining seats, prototype B style).
  const featured = useMemo(() => {
    if (!activeDay) return null;
    const open = activeDay.items
      .filter((c) => c.viewerBookingStatus !== "booked" && c.bookedCount < c.capacity)
      .sort((a, b) => a.capacity - a.bookedCount - (b.capacity - b.bookedCount));
    return open[0] ?? null;
  }, [activeDay]);

  if (days.length === 0) {
    return (
      <div className="rounded-2xl border border-volt-border bg-volt-surface p-8 text-center">
        <p className="font-display text-lg font-semibold text-volt-text">No upcoming classes scheduled</p>
        <p className="mt-2 text-sm text-volt-muted">Check back soon for new sessions.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Prototype C header + day selector */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">CLASS SCHEDULE</p>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">
            {activeDay.heading}
          </h1>
        </div>

        <div
          role="tablist"
          aria-label="Filter schedule by day"
          className="flex flex-wrap gap-1.5 rounded-2xl border border-volt-border bg-volt-surface p-1.5"
        >
          {days.map((day) => {
            const isSelected = day.key === activeDay.key;
            return (
              <button
                key={day.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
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

      {/* Prototype B booking card restyled dark (shown for a featured open class on the selected day) */}
      {featured && (
        <section
          aria-label="Featured class"
          className="grid grid-cols-1 gap-6 rounded-2xl border border-volt-border bg-volt-surface p-6 md:grid-cols-2 md:gap-8"
        >
          <div className="flex flex-col justify-between gap-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-lime">
                {formatDayHeading(featured.startsAt).toUpperCase()}
              </p>
              <h2 className="mt-2 font-display text-3xl font-bold uppercase tracking-tight text-volt-text">
                {featured.title}
              </h2>
              <p className="mt-1.5 text-sm text-volt-muted">With Coach {featured.trainerName}</p>
            </div>

            <div className="flex items-baseline gap-3">
              <span className="font-display text-4xl font-bold tracking-tight text-volt-text tabular-nums">
                {formatTime(featured.startsAt)}
              </span>
              <span className="text-sm text-volt-muted">
                {formatDurationMinutes(featured.startsAt, featured.endsAt)}
              </span>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-5 border-t border-volt-border pt-5 md:border-t-0 md:border-l md:pl-8 md:pt-0">
            <div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">SEATS</p>
              <SeatDotMatrix bookedCount={featured.bookedCount} capacity={featured.capacity} />
              {(() => {
                const left = Math.max(0, featured.capacity - featured.bookedCount);
                return (
                  <p className="mt-3 text-sm font-semibold text-volt-lime">
                    {left === 1 ? `1 seat left of ${featured.capacity}` : `${left} seats left of ${featured.capacity}`}
                  </p>
                );
              })()}
              <p className="mt-2 text-xs text-volt-muted">
                {activePlanName ? `Covered by your ${activePlanName} plan` : "Active membership required to book"}
              </p>
              <p className="mt-1 text-xs text-volt-muted">
                Free cancellation until {formatTime(getCancellationDeadline(featured.startsAt))}
              </p>
            </div>

            <div className="flex justify-end">
              <BookClassButton
                classId={featured.id}
                isBooked={featured.viewerBookingStatus === "booked"}
                isFull={featured.bookedCount >= featured.capacity}
                label={featured.capacity - featured.bookedCount === 1 ? "Book the last seat" : "Book seat"}
              />
            </div>
          </div>
        </section>
      )}

      {/* Prototype C schedule list */}
      <div className="overflow-hidden rounded-2xl border border-volt-border bg-volt-surface">
        <ul className="divide-y divide-volt-border">
          {activeDay.items.map((item) => {
            const isBooked = item.viewerBookingStatus === "booked";
            const isFull = item.bookedCount >= item.capacity;
            const seatsLeft = Math.max(0, item.capacity - item.bookedCount);
            const ratio = Math.min(100, Math.round((item.bookedCount / item.capacity) * 100));

            return (
              <li
                key={item.id}
                className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-5 sm:items-center">
                  <div className="w-16 shrink-0">
                    <p className="font-display text-base font-bold text-volt-text tabular-nums">
                      {formatTime(item.startsAt)}
                    </p>
                    <p className="text-xs text-volt-muted">
                      {formatDurationMinutes(item.startsAt, item.endsAt)}
                    </p>
                  </div>

                  <div>
                    <h3 className="font-display text-base font-semibold text-volt-text">{item.title}</h3>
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
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-volt-surface-2">
                      <div
                        className={`h-full rounded-full ${
                          isFull ? "bg-volt-muted/60" : "bg-volt-lime"
                        }`}
                        style={{ width: `${ratio}%` }}
                      />
                    </div>
                  </div>

                  <BookClassButton
                    classId={item.id}
                    isBooked={isBooked}
                    isFull={isFull}
                    compact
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
