import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { StaffPlaceholder } from "@/components/StaffPlaceholder";
import { ROLE } from "@/db/schema";
import { getPortalGate } from "@/lib/ui/portal";

async function TrainerLayoutContent({ children }: { children: ReactNode }) {
  const gate = await getPortalGate(ROLE.TRAINER);
  // Wrong role: never render trainer page children.
  if (gate.status !== "ok") return <StaffPlaceholder user={gate.user} />;
  return (
    <AppShell userName={gate.viewer.name} portal="trainer">
      {children}
    </AppShell>
  );
}

export default function TrainerLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <TrainerLayoutContent>{children}</TrainerLayoutContent>
    </Suspense>
  );
}
