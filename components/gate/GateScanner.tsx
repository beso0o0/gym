"use client";

import { useState, type FormEvent } from "react";
import { gateResultSchema, type GateError } from "@/lib/gate/result";
import { RENEWAL_WINDOW_DAYS } from "@/lib/payments/renewal-window";
import { formatDaysLeft, formatFullDate } from "@/lib/ui/dates";

type ScanError = GateError | "UNAUTHENTICATED" | "FORBIDDEN" | "INTERNAL";

const LABELS: Record<ScanError, string> = {
  INVALID_TOKEN: "Invalid code",
  EXPIRED: "Code expired: ask the member to refresh",
  REPLAYED: "Code already used",
  NO_ACTIVE_MEMBERSHIP: "No active membership",
  FROZEN: "Membership frozen",
  COOLDOWN: "Already checked in recently",
  RATE_LIMITED: "Too many scans: wait a moment",
  UNAUTHENTICATED: "Session expired: sign in again",
  FORBIDDEN: "Not allowed to scan",
  INTERNAL: "Gate error: try again",
};

const DAY_MS = 86_400_000;

type Outcome =
  | { ok: true; name: string; endsAt: Date }
  | { ok: false; label: string; code: string };

/**
 * Display only. Same comparison as renewalWindow(): the warning shows exactly while the member can
 * renew (ends_at - now <= RENEWAL_WINDOW_DAYS days).
 */
function validity(endsAt: Date, now: Date): { text: string; warn: boolean } {
  const msLeft = endsAt.getTime() - now.getTime();
  const daysLeft = Math.ceil(msLeft / DAY_MS);
  return {
    text: `valid until ${formatFullDate(endsAt)} (${formatDaysLeft(daysLeft)})`,
    warn: msLeft <= RENEWAL_WINDOW_DAYS * DAY_MS,
  };
}

/**
 * Paste a member's check-in token and send it to the EXISTING POST /api/gate/check-in, exactly as
 * a gate device would. No gate logic here: the route decides and this only shows the answer.
 * Used on /staff (TRAINER and ADMIN); it offers no membership actions.
 */
export function GateScanner() {
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = token.trim();
    if (!value || pending) return;
    setPending(true);
    setOutcome(null);
    try {
      const res = await fetch("/api/gate/check-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: value }),
        cache: "no-store",
      });
      const body: unknown = await res.json().catch(() => null);
      const parsed = gateResultSchema.safeParse(body);
      if (parsed.success && parsed.data.ok) {
        setOutcome({ ok: true, name: parsed.data.member.name, endsAt: new Date(parsed.data.membership.endsAt) });
        setToken("");
      } else {
        // Gate errors parse; UNAUTHENTICATED / FORBIDDEN / INTERNAL come from the route wrapper.
        const raw = body as { error?: unknown } | null;
        const code = typeof raw?.error === "string" ? raw.error : "INTERNAL";
        setOutcome({ ok: false, code, label: LABELS[code as ScanError] ?? LABELS.INTERNAL });
      }
    } catch {
      setOutcome({ ok: false, code: "NETWORK", label: "Network error: try again" });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label htmlFor="gate-token" className="text-sm font-medium text-volt-text">
        Member check-in token
      </label>
      <textarea
        id="gate-token"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        rows={3}
        maxLength={512}
        spellCheck={false}
        autoComplete="off"
        placeholder="Paste the token copied from the member's check-in page"
        className="w-full resize-none rounded-xl border border-volt-border bg-volt-bg px-3.5 py-2.5 font-mono text-xs text-volt-text placeholder:text-volt-muted/80 focus:border-volt-lime focus:outline-none"
      />
      <button
        type="submit"
        disabled={pending || token.trim() === ""}
        aria-busy={pending}
        className="inline-flex min-h-11 items-center justify-center rounded-full bg-volt-lime px-6 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Checking..." : "Check in"}
      </button>
      <div aria-live="polite" className="min-h-12">
        {outcome?.ok && <ScanSuccess name={outcome.name} endsAt={outcome.endsAt} />}
        {outcome && !outcome.ok && (
          <p
            role="alert"
            className="rounded-xl border border-volt-danger/40 bg-volt-danger/10 px-3.5 py-2.5 text-sm font-semibold text-volt-danger"
          >
            {outcome.label} <span className="font-mono text-xs opacity-80">({outcome.code})</span>
          </p>
        )}
      </div>
    </form>
  );
}

function ScanSuccess({ name, endsAt }: { name: string; endsAt: Date }) {
  const { text, warn } = validity(endsAt, new Date());
  // No warning token in the design system yet: Tailwind amber, plus a text cue so color is not the only signal.
  const tone = warn
    ? "border-amber-400/40 bg-amber-400/10 text-amber-300"
    : "border-volt-success/40 bg-volt-success/10 text-volt-success";
  return (
    <p className={`rounded-xl border px-3.5 py-2.5 text-sm font-semibold ${tone}`}>
      ✓ {name} — {text}
      {warn && <span className="mt-0.5 block text-xs font-medium">Renewal due soon</span>}
    </p>
  );
}
