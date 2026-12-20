"use client";

import { useState, type FormEvent } from "react";
import type { GateError } from "@/lib/gate/result";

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

type Outcome = { ok: true; name: string } | { ok: false; label: string; code: string };

/**
 * Paste a member's check-in token and send it to the EXISTING POST /api/gate/check-in, exactly as
 * a gate device would. No gate logic here: the route decides and this only shows the answer.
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
      const body = (await res.json().catch(() => null)) as
        | { ok: true; member: { name: string } }
        | { ok: false; error: string }
        | null;
      if (body?.ok) {
        setOutcome({ ok: true, name: body.member.name });
        setToken("");
      } else {
        const code = body && !body.ok ? body.error : "INTERNAL";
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
        {outcome?.ok && (
          <p className="rounded-xl border border-volt-success/40 bg-volt-success/10 px-3.5 py-2.5 text-sm font-semibold text-volt-success">
            ✓ Welcome, {outcome.name}
          </p>
        )}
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
