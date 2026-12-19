import type { MemberBookingItem } from "@/lib/data/bookings";
import { isCancellationOpen } from "./dates";

type BookingView = Pick<MemberBookingItem, "status" | "classStatus" | "startsAt">;

export type BadgeTone = "success" | "muted" | "danger";

/** One place that decides what a booking row says, so every page shows the same thing. */
export function bookingBadge(booking: BookingView, now: Date = new Date()): { label: string; tone: BadgeTone } {
  if (booking.status === "cancelled") return { label: "Cancelled", tone: "muted" };
  if (booking.classStatus === "cancelled") return { label: "Class cancelled", tone: "danger" };
  if (booking.startsAt.getTime() <= now.getTime()) return { label: "Booked", tone: "muted" };
  return { label: "Booked", tone: "success" };
}

/** Whether to offer a Cancel button. The server still decides (cutoff, scope, status). */
export function canCancelBooking(booking: BookingView, now: Date = new Date()): boolean {
  return (
    booking.status === "booked" &&
    booking.classStatus === "scheduled" &&
    isCancellationOpen(booking.startsAt, now)
  );
}
