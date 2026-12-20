import "server-only";
import { ROLE } from "@/db/schema";
import { AuthError, hasRole, STAFF_ROLES, type SessionUser } from "@/lib/auth";
import {
  listAdminMembers,
  listFreezeDeskMembers,
  listPaymentsToReview,
  type AdminMemberRow,
  type AdminMembersQuery,
  type FreezeDeskMemberRow,
  type MembersPage,
  type PaymentToReview,
} from "./admin";
import { listTrainerClasses, type TrainerClassItem } from "./trainer";

export type StaffPageData = {
  classes: { upcoming: TrainerClassItem[]; past: TrainerClassItem[] };
  members:
    | ({ mode: "admin" } & MembersPage<AdminMemberRow>)
    | ({ mode: "desk" } & MembersPage<FreezeDeskMemberRow>);
  /** ADMIN only; null for a TRAINER. */
  paymentsToReview: PaymentToReview[] | null;
};

/**
 * Everything /staff renders, chosen by role on the server. This composes the existing data
 * functions, and each one keeps its own role check: a TRAINER can never load the admin members
 * table or the payments list, even if this function were wrong.
 *  - TRAINER and ADMIN: own classes (trainer_id = viewer.id).
 *  - ADMIN: the full members table (all actions, "Frozen by") and payments to review.
 *  - TRAINER: the freeze desk (name, state, end date; Freeze / Unfreeze only).
 */
export async function loadStaffPage(viewer: SessionUser, query: AdminMembersQuery): Promise<StaffPageData> {
  if (!hasRole(viewer, ...STAFF_ROLES)) throw new AuthError("FORBIDDEN");

  if (hasRole(viewer, ROLE.ADMIN)) {
    const [classes, members, paymentsToReview] = await Promise.all([
      listTrainerClasses(viewer),
      listAdminMembers(viewer, query),
      listPaymentsToReview(viewer),
    ]);
    return { classes, members: { mode: "admin", ...members }, paymentsToReview };
  }

  const [classes, members] = await Promise.all([listTrainerClasses(viewer), listFreezeDeskMembers(viewer, query)]);
  return { classes, members: { mode: "desk", ...members }, paymentsToReview: null };
}
