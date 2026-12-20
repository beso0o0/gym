import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { StaffPlaceholder } from "@/components/StaffPlaceholder";
import { ROLE } from "@/db/schema";
import { getPortalGate } from "@/lib/ui/portal";

async function AdminLayoutContent({ children }: { children: ReactNode }) {
  const gate = await getPortalGate(ROLE.ADMIN);
  // Wrong role: never render admin page children.
  if (gate.status !== "ok") return <StaffPlaceholder user={gate.user} />;
  return (
    <AppShell userName={gate.viewer.name} portal="admin">
      {children}
    </AppShell>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <AdminLayoutContent>{children}</AdminLayoutContent>
    </Suspense>
  );
}
