export const GYM_TIME_ZONE = "Africa/Cairo";
export const CANCELLATION_CUTOFF_MS = 2 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_ORDER = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"] as const;

const keyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: GYM_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const weekdayFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: GYM_TIME_ZONE,
  weekday: "short",
});

const longWeekdayFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: GYM_TIME_ZONE,
  weekday: "long",
});

const monthDayFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: GYM_TIME_ZONE,
  month: "short",
  day: "numeric",
});

const fullDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: GYM_TIME_ZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
});

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: GYM_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const dayNumFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: GYM_TIME_ZONE,
  day: "numeric",
});

/** YYYY-MM-DD in Africa/Cairo. */
export function cairoDateKey(date: Date): string {
  return keyFormatter.format(date);
}

/** Midday UTC anchor for a YYYY-MM-DD key so adding whole days never crosses a DST boundary in Cairo. */
function anchorFromKey(key: string): Date {
  return new Date(`${key}T12:00:00Z`);
}

/** Whole Cairo calendar days from `from` to `to` (negative if `to` is earlier). */
function calendarDaysBetween(from: Date, to: Date): number {
  const diff = anchorFromKey(cairoDateKey(to)).getTime() - anchorFromKey(cairoDateKey(from)).getTime();
  return Math.round(diff / DAY_MS);
}

const wallClockFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: GYM_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** Cairo's offset from UTC (ms) at the given instant: +2h in winter, +3h during DST. */
function cairoOffsetMs(instant: Date): number {
  const parts: Record<string, number> = {};
  for (const part of wallClockFormatter.formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wallAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant at which the Cairo wall clock reads `hour:minute` on the Cairo day that is
 * `daysFromToday` days after today. The offset is resolved at the target instant (two passes),
 * so it stays correct on the days Egypt's DST starts or ends.
 */
export function cairoWallTime(daysFromToday: number, hour: number, minute: number, now: Date = new Date()): Date {
  const targetDay = anchorFromKey(cairoDateKey(now)).getTime() + daysFromToday * DAY_MS;
  const [year, month, day] = cairoDateKey(new Date(targetDay)).split("-").map(Number);
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const first = wallAsUtc - cairoOffsetMs(new Date(wallAsUtc - 3 * 60 * 60 * 1000));
  return new Date(wallAsUtc - cairoOffsetMs(new Date(first)));
}

export type WeekDaySlot = {
  key: string;
  shortLabel: string;
  letter: string;
};

/** Seven days (Sat..Fri) in Africa/Cairo containing `now`. */
export function getCairoWeekDays(now: Date = new Date()): WeekDaySlot[] {
  const todayAnchor = anchorFromKey(cairoDateKey(now));
  const todayWeekday = weekdayFormatter.format(todayAnchor) as (typeof WEEKDAY_ORDER)[number];
  const offset = WEEKDAY_ORDER.indexOf(todayWeekday);
  const saturdayAnchor = new Date(todayAnchor.getTime() - (offset === -1 ? 0 : offset) * DAY_MS);

  return WEEKDAY_ORDER.map((shortLabel, idx) => {
    const day = new Date(saturdayAnchor.getTime() + idx * DAY_MS);
    return {
      key: cairoDateKey(day),
      shortLabel,
      letter: shortLabel[0],
    };
  });
}

export function formatHeaderDate(date: Date = new Date()): string {
  return `${longWeekdayFormatter.format(date).toUpperCase()}, ${monthDayFormatter.format(date).toUpperCase()}`;
}

export function formatDayHeading(date: Date): string {
  return `${longWeekdayFormatter.format(date)}, ${monthDayFormatter.format(date)}`;
}

export function formatDayTab(date: Date): { key: string; shortDay: string; dayNum: string } {
  return {
    key: cairoDateKey(date),
    shortDay: weekdayFormatter.format(date),
    dayNum: dayNumFormatter.format(date),
  };
}

export function formatShortDate(date: Date): string {
  return monthDayFormatter.format(date);
}

export function formatFullDate(date: Date): string {
  return fullDateFormatter.format(date);
}

export function formatTime(date: Date): string {
  return timeFormatter.format(date);
}

export function formatTimeRange(startsAt: Date, endsAt: Date): string {
  return `${formatTime(startsAt)}–${formatTime(endsAt)}`;
}

export function formatDurationMinutes(startsAt: Date, endsAt: Date): string {
  const mins = Math.max(1, Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000));
  return `${mins} min`;
}

export function getCairoDayBadge(date: Date): { weekday: string; day: string } {
  return {
    weekday: weekdayFormatter.format(date).toUpperCase(),
    day: dayNumFormatter.format(date),
  };
}

export function formatRelativeDay(date: Date, now: Date = new Date()): string {
  const targetKey = cairoDateKey(date);
  const todayAnchor = anchorFromKey(cairoDateKey(now));
  const todayKey = cairoDateKey(todayAnchor);
  const tomorrowKey = cairoDateKey(new Date(todayAnchor.getTime() + DAY_MS));

  if (targetKey === todayKey) return "Today";
  if (targetKey === tomorrowKey) return "Tomorrow";
  return `${weekdayFormatter.format(date)}, ${monthDayFormatter.format(date)}`;
}

export function getCancellationDeadline(startsAt: Date): Date {
  return new Date(startsAt.getTime() - CANCELLATION_CUTOFF_MS);
}

/** True while a member can still cancel (same strict comparison as the server's UPDATE). */
export function isCancellationOpen(startsAt: Date, now: Date = new Date()): boolean {
  return startsAt.getTime() - now.getTime() > CANCELLATION_CUTOFF_MS;
}

/** "17:00" when the deadline is today (Cairo), otherwise "Tomorrow, 07:00" / "Mon, Dec 14, 07:00". */
export function formatCancellationDeadline(startsAt: Date, now: Date = new Date()): string {
  const deadline = getCancellationDeadline(startsAt);
  const time = formatTime(deadline);
  return cairoDateKey(deadline) === cairoDateKey(now) ? time : `${formatRelativeDay(deadline, now)}, ${time}`;
}

export function membershipProgress(
  membership: { startsAt: Date; endsAt: Date },
  now: Date = new Date(),
): { totalDays: number; daysLeft: number; percent: number } {
  const totalDays = Math.max(1, calendarDaysBetween(membership.startsAt, membership.endsAt));
  const daysLeft = Math.min(totalDays, Math.max(0, calendarDaysBetween(now, membership.endsAt)));
  return { totalDays, daysLeft, percent: Math.round((daysLeft / totalDays) * 100) };
}

export function formatDaysLeft(daysLeft: number): string {
  if (daysLeft <= 0) return "Ends today";
  return daysLeft === 1 ? "1 day left" : `${daysLeft} days left`;
}

export function pickDisplayMembership<T extends { status: string; startsAt: Date; endsAt: Date }>(
  memberships: readonly T[],
  now: Date = new Date(),
): { active: T | null; current: T | null; sorted: T[] } {
  const sorted = [...memberships].sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime());
  const active =
    sorted.find((m) => m.status === "active" && m.endsAt.getTime() > now.getTime()) ?? null;
  return { active, current: active ?? sorted[0] ?? null, sorted };
}
