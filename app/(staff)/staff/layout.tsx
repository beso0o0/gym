import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { StaffPlaceholder } from "@/components/StaffPlaceholder";
import { ROLE } from "@/db/schema";
import { hasRole, STAFF_ROLES } from "@/lib/auth";
import { getPortalGate } from "@/lib/ui/portal";

async function StaffLayoutContent({ children }: { children: ReactNode }) {
  const gate = await getPortalGate(...STAFF_ROLES);
  // Wrong role: never render staff page children.
  if (gate.status !== "ok") return <StaffPlaceholder user={gate.user} />;
  // The label is chosen here on the server; the client never compares roles.
  const roleLabel = hasRole(gate.viewer, ROLE.ADMIN) ? "Owner · Admin" : "Trainer";
  return (
    <AppShell userName={gate.viewer.name} portal="staff" roleLabel={roleLabel}>
      {children}
    </AppShell>
  );
}

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <StaffLayoutContent>{children}</StaffLayoutContent>
    </Suspense>
  );
}
