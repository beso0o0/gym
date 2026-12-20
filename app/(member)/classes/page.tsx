import { Suspense } from "react";
import { ScheduleView } from "@/components/ScheduleView";
import { listUpcomingClasses } from "@/lib/data/classes";
import { listMemberships } from "@/lib/data/memberships";
import { activeMembershipWindows } from "@/lib/ui/coverage";
import { getMemberGate } from "@/lib/ui/member-auth";

async function ClassesContent() {
  const gate = await getMemberGate();
  if (gate.status !== "ok") return null;

  const [classes, memberships] = await Promise.all([
    listUpcomingClasses(gate.viewer),
    listMemberships(gate.viewer),
  ]);

  return <ScheduleView classes={classes} membershipWindows={activeMembershipWindows(memberships)} />;
}

export default function ClassesPage() {
  return (
    <Suspense fallback={<div className="h-80 animate-pulse rounded-2xl bg-volt-surface" />}>
      <ClassesContent />
    </Suspense>
  );
}
