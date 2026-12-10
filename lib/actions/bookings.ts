"use server";

import { ROLE, type Booking } from "@/db/schema";
import { ok, parseInput, runAction, type ActionResult } from "@/lib/action-result";
import { requireRole, requireUser } from "@/lib/auth";
import * as bookings from "@/lib/data/bookings";
import { bookClassSchema, bookingIdSchema } from "@/lib/validation";

/** MEMBER only. Input: { classId, idempotencyKey }. Retrying with the same key replays the first outcome. */
export async function bookClass(input: unknown): Promise<ActionResult<Booking>> {
  return runAction(async () => {
    const viewer = await requireRole(ROLE.MEMBER);
    const parsed = parseInput(bookClassSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await bookings.bookClass(viewer, parsed.data));
  });
}

/** MEMBER: own. TRAINER: bookings in own classes. ADMIN: all. Out of scope -> NOT_FOUND. */
export async function getBooking(input: unknown): Promise<ActionResult<Booking>> {
  return runAction(async () => {
    const viewer = await requireUser();
    const parsed = parseInput(bookingIdSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await bookings.getBooking(viewer, parsed.data.bookingId));
  });
}

export async function listBookings(): Promise<ActionResult<Booking[]>> {
  return runAction(async () => {
    const viewer = await requireUser();
    return ok(await bookings.listBookings(viewer));
  });
}

/** Scoped like getBooking. Members only before the cutoff. Already cancelled -> ok (idempotent). */
export async function cancelBooking(input: unknown): Promise<ActionResult<Booking>> {
  return runAction(async () => {
    const viewer = await requireUser();
    const parsed = parseInput(bookingIdSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await bookings.cancelBooking(viewer, parsed.data.bookingId));
  });
}
