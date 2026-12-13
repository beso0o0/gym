"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { bookClass } from "@/lib/actions/bookings";
import {
  formatActionError,
  isSignedOutError,
  isStaleViewError,
  NETWORK_RETRY_MESSAGE,
} from "@/lib/ui/booking-errors";

type BookClassButtonProps = {
  classId: string;
  isBooked: boolean;
  isFull: boolean;
  /** UI hint: no active membership covers this class. The server still decides. */
  needsMembership?: boolean;
  label?: string;
};

const PILL = "inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm";

export function BookClassButton({
  classId,
  isBooked,
  isFull,
  needsMembership = false,
  label = "Book",
}: BookClassButtonProps) {
  const router = useRouter();
  // One key per booking attempt. It survives only a failure with no response at all, so a
  // retry replays the same attempt; any response from the server ends the attempt.
  const attemptKeyRef = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (isBooked) {
    return (
      <span className={`${PILL} border border-volt-success/40 bg-volt-success/10 font-semibold text-volt-success`}>
        Booked
      </span>
    );
  }

  if (isFull) {
    return (
      <button
        type="button"
        disabled
        className={`${PILL} cursor-not-allowed border border-volt-border bg-volt-surface-2 font-medium text-volt-muted`}
      >
        Full
      </button>
    );
  }

  if (needsMembership) {
    return (
      <Link
        href="/membership"
        className={`${PILL} border border-volt-border font-semibold text-volt-text transition-colors hover:border-volt-lime hover:text-volt-lime`}
      >
        Membership needed
      </Link>
    );
  }

  async function handleBook() {
    if (pending) return;
    setPending(true);
    setError(null);

    const idempotencyKey = attemptKeyRef.current ?? crypto.randomUUID();
    attemptKeyRef.current = idempotencyKey;

    try {
      const res = await bookClass({ classId, idempotencyKey });
      attemptKeyRef.current = null; // a response arrived: the next click is a new attempt
      if (res.ok) {
        router.refresh();
      } else if (isSignedOutError(res.error)) {
        router.push("/login");
      } else {
        setError(formatActionError(res.error));
        if (isStaleViewError(res.error)) router.refresh(); // seats or bookings changed under us
      }
    } catch {
      // No response (network failure): keep the key so the next click retries the same attempt.
      setError(NETWORK_RETRY_MESSAGE);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <button
        type="button"
        onClick={handleBook}
        disabled={pending}
        aria-busy={pending}
        className={`${PILL} bg-volt-lime font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover disabled:cursor-not-allowed disabled:opacity-60`}
      >
        {pending ? "Booking..." : label}
      </button>
      {error && (
        <p role="alert" className="max-w-56 text-right text-xs font-medium text-volt-danger">
          {error}
        </p>
      )}
    </div>
  );
}
