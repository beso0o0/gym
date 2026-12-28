"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionError } from "@/lib/action-result";
import { createMembership, freezeMembership, renewMembership, unfreezeMembership } from "@/lib/actions/memberships";

type MemberState = "active" | "frozen" | "expired" | "cancelled" | "none";

const ERRORS: Partial<Record<ActionError, string>> = {
  CONFLICT: "This member already has an active or frozen plan.",
  INVALID_STATE: "Not allowed in the current state (it may have changed). Refresh and retry.",
  NOT_FOUND: "Membership not found.",
  INVALID_INPUT: "Pick an end date after the current one.",
  FORBIDDEN: "Admins only.",
  UNAUTHENTICATED: "Session expired. Sign in again.",
};

const DAY_MS = 86_400_000;
/** A desk-assigned plan matches an online one: monthly, 30 days. */
const ADD_PLAN_DAYS = 30;

const todayIso = () => new Date().toISOString().slice(0, 10);

/** startsAt: now if the picked day is today (so the plan is usable at once), else that day 00:00 UTC. */
function addPlanPeriod(startDate: string): { startsAt: string; endsAt: string } {
  const start = startDate === todayIso() ? new Date() : new Date(`${startDate}T00:00:00Z`);
  return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + ADD_PLAN_DAYS * DAY_MS).toISOString() };
}

/** Default renewal end: 30 days after max(today, current end), as yyyy-mm-dd. */
function defaultRenewDate(endsAtIso: string | null): string {
  const base = Math.max(Date.now(), endsAtIso ? new Date(endsAtIso).getTime() : 0);
  return new Date(base + 30 * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Row actions wired to the EXISTING admin server actions. The server re-checks the role and the
 * allowed transition; hiding buttons here is only convenience.
 */
export function MemberRowActions({
  userId,
  membershipId,
  state,
  endsAt,
  memberName,
  freezeLocked,
}: {
  userId: string;
  membershipId: string | null;
  state: MemberState;
  endsAt: string | null;
  memberName: string;
  freezeLocked: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [renewDate, setRenewDate] = useState(() => defaultRenewDate(endsAt));
  const [startDate, setStartDate] = useState(todayIso);
  // The server decides (CONFLICT if a current plan exists); this only offers the button.
  const canAddPlan = state === "none" || state === "cancelled" || state === "expired";
  const id = membershipId;

  function run(action: () => Promise<{ ok: boolean; error?: ActionError }>) {
    setError(null);
    startTransition(async () => {
      try {
        const res = await action();
        if (res.ok) router.refresh();
        else setError(ERRORS[res.error!] ?? "Something went wrong. Try again.");
      } catch {
        setError("Network error. Try again.");
      }
    });
  }

  const button =
    "inline-flex min-h-9 items-center justify-center rounded-full border border-volt-border px-3 text-xs font-semibold text-volt-text transition-colors hover:border-volt-lime disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="flex flex-col items-start gap-1.5 md:items-end">
      <div className="flex flex-wrap items-center gap-2 md:justify-end">
        {canAddPlan && (
          <>
            <label className="sr-only" htmlFor={`start-${userId}`}>
              Plan start date for {memberName}
            </label>
            <input
              id={`start-${userId}`}
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="min-h-9 rounded-lg border border-volt-border bg-volt-bg px-2 text-xs text-volt-text focus:border-volt-lime focus:outline-none"
            />
            <button
              type="button"
              disabled={pending || !startDate}
              onClick={() => run(() => createMembership({ userId, plan: "monthly", ...addPlanPeriod(startDate) }))}
              className={button}
              aria-label={`Add a ${ADD_PLAN_DAYS}-day plan for ${memberName}`}
            >
              Add plan
            </button>
          </>
        )}
        {id && state === "active" && freezeLocked && (
          <span className="text-xs text-volt-muted">Shared demo account: freeze is off</span>
        )}
        {id && state === "active" && !freezeLocked && (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => freezeMembership({ membershipId: id }))}
            className={button}
            aria-label={`Freeze ${memberName}'s membership`}
          >
            Freeze
          </button>
        )}
        {id && state === "frozen" && (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => unfreezeMembership({ membershipId: id }))}
            className={button}
            aria-label={`Unfreeze ${memberName}'s membership`}
          >
            Unfreeze
          </button>
        )}
        {id && (state === "active" || state === "expired") && (
          <>
            <label className="sr-only" htmlFor={`renew-${id}`}>
              New end date for {memberName}
            </label>
            <input
              id={`renew-${id}`}
              type="date"
              value={renewDate}
              onChange={(e) => setRenewDate(e.target.value)}
              className="min-h-9 rounded-lg border border-volt-border bg-volt-bg px-2 text-xs text-volt-text focus:border-volt-lime focus:outline-none"
            />
            <button
              type="button"
              disabled={pending || !renewDate}
              onClick={() => run(() => renewMembership({ membershipId: id, endsAt: renewDate }))}
              className={button}
              aria-label={`Renew ${memberName}'s membership`}
            >
              Renew
            </button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-volt-danger">
          {error}
        </p>
      )}
    </div>
  );
}
