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

export function isWithinCancellationWindow(startsAt: Date, now: Date = new Date()): boolean {
  return startsAt.getTime() - now.getTime() > CANCELLATION_CUTOFF_MS;
}

export function daysRemaining(endsAt: Date, now: Date = new Date()): number {
  const diff = endsAt.getTime() - now.getTime();
  return Math.max(0, Math.ceil(diff / DAY_MS));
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
