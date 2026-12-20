import { Suspense } from "react";
import { getMemberGate } from "@/lib/ui/member-auth";
import { CheckInQr } from "./CheckInQr";

async function CheckInContent() {
  // Each page enforces requireRole(MEMBER) itself; the layout check alone does not protect it.
  const gate = await getMemberGate();
  if (gate.status !== "ok") return null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">CHECK-IN</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">Show this at the gate</h1>
      </div>

      <section
        aria-label="Check-in code"
        className="flex flex-col items-center gap-4 rounded-2xl border border-volt-border bg-volt-surface p-6 sm:p-8"
      >
        <CheckInQr />
        <p className="max-w-sm text-center text-sm leading-relaxed text-volt-muted">
          Each code works once and expires after a minute. Keep this page open while you queue; a screenshot
          will not work.
        </p>
      </section>
    </div>
  );
}

export default function CheckInPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-volt-surface" />}>
      <CheckInContent />
    </Suspense>
  );
}
