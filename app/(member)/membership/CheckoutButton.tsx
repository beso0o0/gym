"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { startPurchaseCheckout, startRenewalCheckout } from "@/lib/actions/payments";
import { formatActionError, isSignedOutError, NETWORK_RETRY_MESSAGE } from "@/lib/ui/booking-errors";

const KINDS = {
  renewal: {
    start: startRenewalCheckout,
    label: "Renew membership",
    invalidState: "This plan can't be renewed online right now. Please contact reception.",
  },
  purchase: {
    start: startPurchaseCheckout,
    label: "Get a membership",
    invalidState: "You already have a plan, or it can only be renewed. Refresh the page.",
  },
} as const;

/**
 * Starts a Stripe Checkout for the member's own plan: a renewal, or a new-plan purchase. Sends only
 * an idempotency key: one per attempt, reused on retry, so a double-click or a retried request
 * after a network error returns the same Checkout page and never creates a second charge.
 */
export function CheckoutButton({ kind }: { kind: keyof typeof KINDS }) {
  const config = KINDS[kind];
  const router = useRouter();
  const attemptKey = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    if (pending) return;
    attemptKey.current ??= crypto.randomUUID();
    setPending(true);
    setError(null);
    try {
      const res = await config.start({ idempotencyKey: attemptKey.current });
      if (res.ok) {
        window.location.assign(res.data.url); // stays pending while the browser leaves
        return;
      }
      if (isSignedOutError(res.error)) {
        router.push("/login");
        return;
      }
      if (res.error === "CONFLICT") {
        // Another checkout of this account is being opened right now (e.g. another tab). Keep the
        // key: once that one is stored, a retry replays it or gets its URL.
        setError("A checkout is already being opened. Wait a moment and try again.");
        setPending(false);
        return;
      }
      // A definite answer ends this attempt; the next click is a new attempt with a new key.
      attemptKey.current = null;
      if (res.error === "RATE_LIMITED") {
        setError(formatActionError(res.error));
      } else if (res.error === "RENEWAL_NOT_OPEN") {
        setError(formatActionError(res.error));
        router.refresh(); // the page then shows when renewal opens
      } else {
        setError(
          res.error === "INVALID_STATE" ? config.invalidState : "We couldn't start the payment. Please try again.",
        );
      }
    } catch {
      // Unknown outcome (network): keep the key so a retry replays the same checkout.
      setError(NETWORK_RETRY_MESSAGE);
    }
    setPending(false);
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        aria-busy={pending}
        className="inline-flex min-h-11 items-center justify-center rounded-full bg-volt-lime px-6 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Opening secure checkout..." : config.label}
      </button>
      {error && (
        <p role="alert" className="text-sm font-medium text-volt-danger">
          {error}
        </p>
      )}
    </div>
  );
}
