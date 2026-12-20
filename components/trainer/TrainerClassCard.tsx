import Link from "next/link";
import { StatusBadge } from "@/components/StatusBadge";
import type { TrainerClassItem } from "@/lib/data/trainer";
import { formatDayHeading, formatTimeRange } from "@/lib/ui/dates";

/** One class with booked/capacity and the roster (names only). */
export function TrainerClassCard({ cls, linkToDetail = true }: { cls: TrainerClassItem; linkToDetail?: boolean }) {
  const full = cls.bookedCount >= cls.capacity;
  const title = linkToDetail ? (
    <Link href={`/trainer/classes/${cls.id}`} className="hover:text-volt-lime hover:underline">
      {cls.title}
    </Link>
  ) : (
    cls.title
  );

  return (
    <article className="rounded-2xl border border-volt-border bg-volt-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-lg font-bold text-volt-text">{title}</h3>
          <p className="mt-0.5 text-sm text-volt-muted">
            {formatDayHeading(cls.startsAt)} · {formatTimeRange(cls.startsAt, cls.endsAt)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {cls.status === "cancelled" && <StatusBadge label="Cancelled" tone="danger" />}
          <StatusBadge label={`${cls.bookedCount}/${cls.capacity} booked`} tone={full ? "danger" : "success"} />
        </div>
      </div>

      {cls.roster.length > 0 ? (
        <ul aria-label={`Roster for ${cls.title}`} className="mt-4 flex flex-wrap gap-2">
          {cls.roster.map((name, i) => (
            <li key={`${name}-${i}`} className="rounded-full bg-volt-surface-2 px-3 py-1 text-xs font-medium text-volt-text">
              {name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-volt-muted">No bookings yet.</p>
      )}
    </article>
  );
}
