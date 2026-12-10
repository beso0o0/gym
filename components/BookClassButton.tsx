"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { bookClass } from "@/lib/actions/bookings";
import { formatActionError, NETWORK_RETRY_MESSAGE } from "@/lib/ui/booking-errors";

type BookClassButtonProps = {
  classId: string;
  isBooked: boolean;
  isFull: boolean;
  label?: string;
  compact?: boolean;
};

export function BookClassButton({
  classId,
  isBooked,
  isFull,
  label = "Book",
  compact = false,
}: BookClassButtonProps) {
  const router = useRouter();
  const retryKeyRef = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (isBooked) {
    return (
      <span
        className={`inline-flex min-h-11 items-center justify-center rounded-full border border-volt-success/40 bg-volt-success/10 font-semibold text-volt-success ${
          compact ? "px-5 text-sm" : "px-6 text-sm"
        }`}
      >
        Booked
      </span>
    );
  }

  if (isFull) {
    return (
      <button
        type="button"
        disabled
        className={`inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-full border border-volt-border bg-volt-surface-2 font-medium text-volt-muted ${
          compact ? "px-5 text-sm" : "px-6 text-sm"
        }`}
      >
        Full
      </button>
    );
  }

  async function handleBook() {
    if (pending) return;
    setPending(true);
    setError(null);

    const idempotencyKey = retryKeyRef.current ?? crypto.randomUUID();
    retryKeyRef.current = idempotencyKey;

    try {
      const res = await bookClass({ classId, idempotencyKey });
      // Any definitive response (success or domain error) ends this attempt; rotate key for the next attempt.
      retryKeyRef.current = null;
      if (res.ok) {
        router.refresh();
      } else {
        setError(formatActionError(res.error));
      }
    } catch {
      // Network failure / no response: retain the key so clicking again retries the exact same attempt.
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
        className={`inline-flex min-h-11 items-center justify-center rounded-full bg-volt-lime font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover disabled:cursor-not-allowed disabled:opacity-60 ${
          compact ? "px-5 text-sm" : "px-6 text-sm"
        }`}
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
