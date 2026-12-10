import { Suspense } from "react";
import { ScheduleView } from "@/components/ScheduleView";
import { listUpcomingClasses } from "@/lib/data/classes";
import { listMemberships } from "@/lib/data/memberships";
import { pickDisplayMembership } from "@/lib/ui/dates";
import { getMemberGate } from "@/lib/ui/member-auth";

async function ClassesContent() {
  const gate = await getMemberGate();
  if (gate.status !== "ok") return null;

  const [classes, memberships] = await Promise.all([
    listUpcomingClasses(gate.viewer),
    listMemberships(gate.viewer),
  ]);

  const { active } = pickDisplayMembership(memberships);

  return <ScheduleView classes={classes} activePlanName={active?.plan ?? null} />;
}

export default function ClassesPage() {
  return (
    <Suspense fallback={<div className="h-80 animate-pulse rounded-2xl bg-volt-surface" />}>
      <ClassesContent />
    </Suspense>
  );
}
