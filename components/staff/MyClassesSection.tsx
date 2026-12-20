import { TrainerClassCard } from "@/components/trainer/TrainerClassCard";
import { SCHEDULE_HORIZON_DAYS } from "@/lib/data/classes";
import { TRAINER_PAST_CLASSES_LIMIT, type TrainerClassItem } from "@/lib/data/trainer";

/** The viewer's own classes with rosters (TRAINER or ADMIN who coaches). Data is scoped by the caller. */
export function MyClassesSection({ classes }: { classes: { upcoming: TrainerClassItem[]; past: TrainerClassItem[] } }) {
  const { upcoming, past } = classes;
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <section aria-labelledby="upcoming-heading" className="flex flex-col gap-4">
        <h2 id="upcoming-heading" className="font-display text-lg font-bold text-volt-text">
          My classes · next {SCHEDULE_HORIZON_DAYS} days
        </h2>
        {upcoming.length === 0 ? (
          <p className="rounded-2xl border border-volt-border bg-volt-surface p-6 text-sm text-volt-muted">
            No classes scheduled in the next {SCHEDULE_HORIZON_DAYS} days.
          </p>
        ) : (
          upcoming.map((cls) => <TrainerClassCard key={cls.id} cls={cls} />)
        )}
      </section>

      {past.length > 0 && (
        <section aria-labelledby="past-heading" className="flex flex-col gap-4">
          <h2 id="past-heading" className="font-display text-lg font-bold text-volt-text">
            Recent · last {TRAINER_PAST_CLASSES_LIMIT}
          </h2>
          {past.map((cls) => (
            <TrainerClassCard key={cls.id} cls={cls} />
          ))}
        </section>
      )}
    </div>
  );
}
