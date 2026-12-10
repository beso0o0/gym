import { z } from "zod";

// All external input is parsed with these at the action boundary.
// strictObject rejects unknown keys, so extra fields (role, userId, ...) cannot be mass-assigned.

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const registerSchema = z.strictObject({
  email,
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(100),
});

export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});

export const classIdSchema = z.strictObject({ classId: z.uuid() });
/** idempotencyKey: client-generated per booking attempt; reuse it when retrying the same attempt. */
export const bookClassSchema = z.strictObject({ classId: z.uuid(), idempotencyKey: z.uuid() });
export const bookingIdSchema = z.strictObject({ bookingId: z.uuid() });
export const membershipIdSchema = z.strictObject({ membershipId: z.uuid() });

export const createClassSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(120),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    capacity: z.coerce.number().int().min(1).max(500),
    /** ADMIN only. A TRAINER always creates classes for themself. */
    trainerId: z.uuid().optional(),
  })
  .refine((c) => c.endsAt > c.startsAt, { message: "must be after startsAt", path: ["endsAt"] });

export const createMembershipSchema = z
  .strictObject({
    userId: z.uuid(),
    plan: z.string().trim().min(1).max(50),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
  })
  .refine((m) => m.endsAt > m.startsAt, { message: "must be after startsAt", path: ["endsAt"] });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type BookClassInput = z.infer<typeof bookClassSchema>;
export type CreateClassInput = z.infer<typeof createClassSchema>;
export type CreateMembershipInput = z.infer<typeof createMembershipSchema>;
