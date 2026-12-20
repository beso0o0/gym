import { Suspense } from "react";
import { GateScannerPanel } from "@/components/staff/GateScannerPanel";
import { MembersSection } from "@/components/staff/MembersSection";
import { MyClassesSection } from "@/components/staff/MyClassesSection";
import { PaymentsToReview } from "@/components/staff/PaymentsToReview";
import { STAFF_ROLES } from "@/lib/auth";
import { adminMembersQuerySchema, type AdminMembersQuery } from "@/lib/data/admin";
import { loadStaffPage } from "@/lib/data/staff";
import { getPortalGate } from "@/lib/ui/portal";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function StaffContent({ searchParams }: { searchParams: SearchParams }) {
  // Each page enforces the role itself; the layout check alone does not protect it.
  const gate = await getPortalGate(...STAFF_ROLES);
  if (gate.status !== "ok") return null;

  // A bad search value shows a notice and the full list.
  const parsed = adminMembersQuerySchema.safeParse(await searchParams);
  const query: AdminMembersQuery = parsed.success ? parsed.data : {};
  // The server decides by role what is loaded (and therefore rendered); see lib/data/staff.ts.
  const data = await loadStaffPage(gate.viewer, query);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">STAFF</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">Staff desk</h1>
      </div>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <MyClassesSection classes={data.classes} />
        <GateScannerPanel />
      </div>

      <MembersSection members={data.members} query={query} invalidQuery={!parsed.success} />

      {data.paymentsToReview && <PaymentsToReview payments={data.paymentsToReview} />}
    </div>
  );
}

export default function StaffPage({ searchParams }: PageProps<"/staff">) {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-volt-surface" />}>
      <StaffContent searchParams={searchParams} />
    </Suspense>
  );
}
