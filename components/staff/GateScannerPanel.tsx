import { GateScanner } from "@/components/gate/GateScanner";

/** Gate check-in for TRAINER and ADMIN. Check-in only: no membership actions here. */
export function GateScannerPanel() {
  return (
    <section id="scanner" aria-labelledby="scanner-heading" className="h-fit rounded-2xl border border-volt-border bg-volt-surface p-5 sm:p-6">
      <h2 id="scanner-heading" className="font-display text-lg font-bold text-volt-text">
        Gate scanner
      </h2>
      <p className="mb-4 mt-1 text-sm text-volt-muted">Paste a member&apos;s check-in token to let them in.</p>
      <GateScanner />
    </section>
  );
}
