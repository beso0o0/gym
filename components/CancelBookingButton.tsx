"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelBooking } from "@/lib/actions/bookings";
import { formatActionError, NETWORK_RETRY_MESSAGE } from "@/lib/ui/booking-errors";

type CancelBookingButtonProps = {
  bookingId: string;
  variant?: "dark" | "lime";
};

export function CancelBookingButton({ bookingId, variant = "dark" }: CancelBookingButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCancel() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await cancelBooking({ bookingId });
      if (res.ok) {
        router.refresh();
      } else {
        setError(formatActionError(res.error));
      }
    } catch {
      setError(NETWORK_RETRY_MESSAGE);
    } finally {
      setPending(false);
    }
  }

  const buttonStyles =
    variant === "lime"
      ? "border-volt-ink/70 bg-transparent text-volt-ink hover:bg-volt-ink hover:text-volt-lime"
      : "border-volt-border bg-volt-surface-2 text-volt-text hover:border-volt-danger/60 hover:text-volt-danger";

  const errorStyles = variant === "lime" ? "text-[#7F1D1D]" : "text-volt-danger";

  return (
    <div className="flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={handleCancel}
        disabled={pending}
        aria-busy={pending}
        className={`inline-flex min-h-11 items-center justify-center rounded-full border px-5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${buttonStyles}`}
      >
        {pending ? "Cancelling..." : "Cancel booking"}
      </button>
      {error && (
        <p role="alert" className={`text-xs font-medium ${errorStyles}`}>
          {error}
        </p>
      )}
    </div>
  );
}
