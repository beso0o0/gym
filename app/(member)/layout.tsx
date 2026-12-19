import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { StaffPlaceholder } from "@/components/StaffPlaceholder";
import { getMemberGate } from "@/lib/ui/member-auth";

function MemberShellFallback() {
  return (
    <div className="min-h-screen bg-volt-bg p-6 lg:pl-72">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="h-10 w-64 animate-pulse rounded-xl bg-volt-surface" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="h-44 animate-pulse rounded-2xl bg-volt-surface" />
          <div className="h-44 animate-pulse rounded-2xl bg-volt-surface" />
          <div className="h-44 animate-pulse rounded-2xl bg-volt-surface" />
        </div>
      </div>
    </div>
  );
}

async function MemberLayoutContent({ children }: { children: ReactNode }) {
  const gate = await getMemberGate();
  // Short-circuit for TRAINER/ADMIN: never render member page children.
  if (gate.status === "staff") {
    return <StaffPlaceholder user={gate.user} />;
  }
  return <AppShell userName={gate.viewer.name}>{children}</AppShell>;
}

export default function MemberLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<MemberShellFallback />}>
      <MemberLayoutContent>{children}</MemberLayoutContent>
    </Suspense>
  );
}
