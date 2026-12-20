/** A member may pay to renew only in the last RENEWAL_WINDOW_DAYS days of the plan, or after it expired. */
export const RENEWAL_WINDOW_DAYS = 3;
const DAY_MS = 86_400_000;

export type RenewalWindow = { open: true } | { open: false; opensAt: Date };

/**
 * The single renewal-window rule, used by the checkout action, the webhook (re-checked at apply
 * time) and the /membership page (display only). Open when the plan is expired, or when
 * ends_at - now <= RENEWAL_WINDOW_DAYS. Frozen/cancelled plans are rejected separately.
 */
export function renewalWindow(membership: { status: string; endsAt: Date }, now: Date): RenewalWindow {
  if (membership.status === "expired") return { open: true };
  const opensAt = new Date(membership.endsAt.getTime() - RENEWAL_WINDOW_DAYS * DAY_MS);
  return now.getTime() >= opensAt.getTime() ? { open: true } : { open: false, opensAt };
}
