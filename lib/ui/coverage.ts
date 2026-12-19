export type MembershipWindow = { startsAt: Date; endsAt: Date };

/** The date ranges of the viewer's active memberships. Dates only: nothing else about them leaves the server. */
export function activeMembershipWindows(
  memberships: readonly (MembershipWindow & { status: string })[],
): MembershipWindow[] {
  return memberships
    .filter((m) => m.status === "active")
    .map((m) => ({ startsAt: m.startsAt, endsAt: m.endsAt }));
}

/**
 * UI hint only: mirrors the booking rule `starts_at <= class start < ends_at` on an active
 * membership. The server stays the authority and answers MEMBERSHIP_REQUIRED if this is wrong.
 */
export function isClassCovered(windows: readonly MembershipWindow[], classStartsAt: Date): boolean {
  const t = classStartsAt.getTime();
  return windows.some((w) => w.startsAt.getTime() <= t && t < w.endsAt.getTime());
}
