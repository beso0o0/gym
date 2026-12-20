/**
 * The single "may start a NEW plan" rule, used by the purchase checkout (under its lock) and by
 * /membership (display only). Allowed when the member has no current plan (frozen, or active and
 * not lapsed) and the latest plan is missing or cancelled. Expired or lapsed plans renew instead.
 * The database backs the "no current plan" half with memberships_one_current_per_user.
 */
export function canStartPurchase(plans: ReadonlyArray<{ status: string; endsAt: Date }>, now: Date): boolean {
  const hasCurrent = plans.some(
    (m) => m.status === "frozen" || (m.status === "active" && m.endsAt.getTime() > now.getTime()),
  );
  if (hasCurrent) return false;
  const latest = [...plans].sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime())[0];
  return latest === undefined || latest.status === "cancelled";
}
