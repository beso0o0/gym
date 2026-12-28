"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionError } from "@/lib/action-result";
import { freezeMembership, unfreezeMembership } from "@/lib/actions/memberships";
import type { MemberState } from "@/lib/data/admin";

const ERRORS: Partial<Record<ActionError, string>> = {
  INVALID_STATE: "Not allowed in the current state (it may have changed). Refresh and retry.",
  NOT_FOUND: "Membership not found.",
  FORBIDDEN: "You are not allowed to do this.",
  UNAUTHENTICATED: "Session expired. Sign in again.",
};

/**
 * Freeze / Unfreeze only: the freeze desk never offers renew, add plan or payments. The server
 * re-checks the role and the allowed transition; hiding buttons here is only convenience.
 */
export function FreezeToggle({
  membershipId,
  state,
  memberName,
}: {
  membershipId: string | null;
  state: MemberState;
  memberName: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (!membershipId || (state !== "active" && state !== "frozen")) {
    return <span className="text-xs text-volt-muted">—</span>;
  }
  const id = membershipId;
  const freezing = state === "active";

  function onClick() {
    setError(null);
    startTransition(async () => {
      try {
        const res = freezing ? await freezeMembership({ membershipId: id }) : await unfreezeMembership({ membershipId: id });
        if (res.ok) router.refresh();
        else setError(ERRORS[res.error] ?? "Something went wrong. Try again.");
      } catch {
        setError("Network error. Try again.");
      }
    });
  }

  return (
    <div className="flex flex-col items-start gap-1.5 md:items-end">
      <button
        type="button"
        disabled={pending}
        onClick={onClick}
        aria-label={`${freezing ? "Freeze" : "Unfreeze"} ${memberName}'s membership`}
        className="inline-flex min-h-9 items-center justify-center rounded-full border border-volt-border px-3 text-xs font-semibold text-volt-text transition-colors hover:border-volt-lime disabled:cursor-not-allowed disabled:opacity-50"
      >
        {freezing ? "Freeze" : "Unfreeze"}
      </button>
      {error && (
        <p role="alert" className="text-xs font-medium text-volt-danger">
          {error}
        </p>
      )}
    </div>
  );
}
