import Link from "next/link";
import { Suspense } from "react";
import { listMemberships } from "@/lib/data/memberships";
import { daysRemaining, formatFullDate, pickDisplayMembership } from "@/lib/ui/dates";
import { getMemberGate } from "@/lib/ui/member-auth";

async function MembershipContent() {
  const gate = await getMemberGate();
  if (gate.status !== "ok") return null;

  const memberships = await listMemberships(gate.viewer);
  const now = new Date();
  const { active, current, sorted } = pickDisplayMembership(memberships, now);
  const isCurrentActive = Boolean(active);
  const totalDays = current
    ? Math.max(1, Math.ceil((current.endsAt.getTime() - current.startsAt.getTime()) / 86_400_000))
    : 30;
  const remaining = current ? daysRemaining(current.endsAt, now) : 0;
  const progress = current ? Math.min(100, Math.max(0, Math.round((remaining / totalDays) * 100))) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">MEMBERSHIP</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">
          Your plan &amp; billing window
        </h1>
      </div>

      {current ? (
        <section
          aria-label="Current membership"
          className="rounded-2xl border border-volt-border bg-volt-surface p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">
              CURRENT PLAN
            </span>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${
                isCurrentActive
                  ? "bg-volt-success/15 text-volt-success"
                  : "bg-volt-surface-2 text-volt-muted"
              }`}
            >
              {isCurrentActive ? "Active" : current.status}
            </span>
          </div>

          <h2 className="mt-4 font-display text-3xl font-bold capitalize tracking-tight text-volt-text">
            {current.plan} plan
          </h2>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-volt-border bg-volt-bg p-4">
              <p className="text-xs text-volt-muted">Start date</p>
              <p className="mt-1 font-display text-base font-semibold text-volt-text">
                {formatFullDate(current.startsAt)}
              </p>
            </div>
            <div className="rounded-xl border border-volt-border bg-volt-bg p-4">
              <p className="text-xs text-volt-muted">Valid until</p>
              <p className="mt-1 font-display text-base font-semibold text-volt-text">
                {formatFullDate(current.endsAt)}
              </p>
            </div>
            <div className="rounded-xl border border-volt-border bg-volt-bg p-4">
              <p className="text-xs text-volt-muted">Remaining</p>
              <p className="mt-1 font-display text-base font-semibold text-volt-lime">
                {isCurrentActive ? `${remaining} days left` : "0 days left"}
              </p>
            </div>
          </div>

          <div className="mt-6">
            <div className="h-2 w-full overflow-hidden rounded-full bg-volt-surface-2">
              <div
                className={`h-full rounded-full ${isCurrentActive ? "bg-volt-lime" : "bg-volt-muted/40"}`}
                style={{ width: `${isCurrentActive ? progress : 0}%` }}
              />
            </div>
            <p className="mt-3 text-sm text-volt-muted">
              {isCurrentActive
                ? "Your plan covers class bookings starting within your active dates."
                : "Your latest plan is not currently active. Contact reception to activate or renew a plan."}
            </p>
          </div>
        </section>
      ) : (
        <section
          aria-label="No membership"
          className="rounded-2xl border border-volt-border bg-volt-surface p-8"
        >
          <h2 className="font-display text-2xl font-bold text-volt-text">No membership on file</h2>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-volt-muted">
            You can browse upcoming classes on the schedule, and once an admin assigns a membership plan to your
            account you will be able to reserve spots.
          </p>
          <Link
            href="/classes"
            className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full bg-volt-lime px-5 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover"
          >
            View class schedule
          </Link>
        </section>
      )}

      {sorted.length > 1 && (
        <section
          aria-label="Membership history"
          className="rounded-2xl border border-volt-border bg-volt-surface p-6"
        >
          <h2 className="font-display text-lg font-bold text-volt-text">Plan history</h2>
          <ul className="mt-4 divide-y divide-volt-border">
            {sorted.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1">
                <div>
                  <p className="font-medium capitalize text-volt-text">{m.plan} plan</p>
                  <p className="mt-0.5 text-xs text-volt-muted">
                    {formatFullDate(m.startsAt)} – {formatFullDate(m.endsAt)}
                  </p>
                </div>
                <span className="rounded-full bg-volt-surface-2 px-3 py-1 text-xs font-medium capitalize text-volt-muted">
                  {m.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function MembershipPage() {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-volt-surface" />}>
      <MembershipContent />
    </Suspense>
  );
}
