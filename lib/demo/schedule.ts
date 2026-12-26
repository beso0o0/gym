import { cairoDateKey, cairoWallTime } from "../ui/dates";

type Slot = { title: string; hour: number; minute: number; durationMin: number; capacity: number };

const slot = (title: string, hour: number, minute: number, durationMin: number, capacity: number): Slot => ({
  title,
  hour,
  minute,
  durationMin,
  capacity,
});

/**
 * The demo gym's week, in Cairo time, indexed by weekday (0 = Sunday). One coach teaches all of it,
 * so classes never overlap, and the times stay clear of the fixed-time classes in scripts/seed.ts.
 * A slot's position is part of its class id: append new slots, do not reorder.
 */
const WEEKLY_TEMPLATE: readonly (readonly Slot[])[] = [
  /* Sun */ [slot("Sunday Sweat", 7, 0, 60, 20), slot("Mobility Flow", 13, 0, 45, 16), slot("Boxing Basics", 20, 0, 50, 12)],
  /* Mon */ [slot("Spin 45", 7, 0, 45, 14), slot("Kettlebell Power", 20, 0, 60, 12)],
  /* Tue */ [slot("Strength Foundations", 7, 0, 60, 10), slot("Core Conditioning", 13, 0, 45, 14), slot("HIIT Express", 20, 30, 45, 12)],
  /* Wed */ [slot("Mobility Flow", 7, 0, 45, 16), slot("Spin 45", 20, 0, 45, 14)],
  /* Thu */ [slot("HIIT Express", 7, 0, 45, 12), slot("Boxing Basics", 16, 0, 50, 12), slot("Strength Foundations", 20, 0, 60, 10)],
  /* Fri */ [slot("Core Conditioning", 14, 30, 45, 14), slot("Mobility Flow", 20, 0, 45, 16)],
  /* Sat */ [slot("Kettlebell Power", 13, 0, 60, 12), slot("Spin 45", 16, 0, 45, 14), slot("HIIT Express", 20, 0, 45, 12)],
];

export type DemoClass = { id: string; title: string; startsAt: Date; endsAt: Date; capacity: number };

/**
 * The template's classes from today to `days` Cairo calendar days ahead (both included), without
 * those that have already started. The id is built from the Cairo date and the slot, so the same
 * class always gets the same id, whenever this runs.
 */
export function demoClassesFor(days: number, now: Date): DemoClass[] {
  const classes: DemoClass[] = [];
  for (let day = 0; day <= days; day++) {
    const dateKey = cairoDateKey(cairoWallTime(day, 12, 0, now));
    const slots = WEEKLY_TEMPLATE[new Date(`${dateKey}T12:00:00Z`).getUTCDay()];
    slots.forEach((s, index) => {
      const startsAt = cairoWallTime(day, s.hour, s.minute, now);
      if (startsAt.getTime() <= now.getTime()) return;
      classes.push({
        id: `40000000-0000-4000-8000-${dateKey.replaceAll("-", "")}${String(index).padStart(4, "0")}`,
        title: s.title,
        startsAt,
        endsAt: new Date(startsAt.getTime() + s.durationMin * 60_000),
        capacity: s.capacity,
      });
    });
  }
  return classes;
}
