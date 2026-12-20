import { Suspense } from "react";
import { GateScanner } from "@/components/gate/GateScanner";
import { TrainerClassCard } from "@/components/trainer/TrainerClassCard";
import { ROLE } from "@/db/schema";
import { listTrainerClasses, TRAINER_PAST_CLASSES_LIMIT } from "@/lib/data/trainer";
import { SCHEDULE_HORIZON_DAYS } from "@/lib/data/classes";
import { getPortalGate } from "@/lib/ui/portal";

async function TrainerContent() {
  // Each page enforces the role itself; the layout check alone does not protect it.
  const gate = await getPortalGate(ROLE.TRAINER);
  if (gate.status !== "ok") return null;

  const { upcoming, past } = await listTrainerClasses(gate.viewer);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">TRAINER</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">My classes</h1>
      </div>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-8">
          <section aria-labelledby="upcoming-heading" className="flex flex-col gap-4">
            <h2 id="upcoming-heading" className="font-display text-lg font-bold text-volt-text">
              Upcoming · next {SCHEDULE_HORIZON_DAYS} days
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

        {/* Gate scanner: check-in only. Trainers get no membership actions (freeze/renew are ADMIN-only). */}
        <section id="scanner" aria-labelledby="scanner-heading" className="order-first h-fit rounded-2xl border border-volt-border bg-volt-surface p-5 sm:p-6 xl:order-none">
          <h2 id="scanner-heading" className="font-display text-lg font-bold text-volt-text">
            Gate scanner
          </h2>
          <p className="mb-4 mt-1 text-sm text-volt-muted">Paste a member&apos;s check-in token to let them in.</p>
          <GateScanner />
        </section>
      </div>
    </div>
  );
}

export default function TrainerPage() {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-volt-surface" />}>
      <TrainerContent />
    </Suspense>
  );
}
