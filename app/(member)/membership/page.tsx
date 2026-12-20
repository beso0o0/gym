import Link from "next/link";
import { Suspense } from "react";
import { listMemberships } from "@/lib/data/memberships";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDaysLeft, formatFullDate, membershipProgress, pickDisplayMembership } from "@/lib/ui/dates";
import { getMemberGate } from "@/lib/ui/member-auth";
import { checkoutReturnSchema } from "@/lib/payments/config";
import { canStartPurchase } from "@/lib/payments/purchase-rule";
import { renewalWindow } from "@/lib/payments/renewal-window";
import { PurchasePanel } from "./PurchasePanel";
import { RenewalPanel } from "./RenewalPanel";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function MembershipContent({ searchParams }: { searchParams: SearchParams }) {
  const gate = await getMemberGate();
  if (gate.status !== "ok") return null;

  const memberships = await listMemberships(gate.viewer);
  const now = new Date();
  const { active, current, sorted } = pickDisplayMembership(memberships, now);
  // Display only: the return from Stripe never changes data. The webhook extends the plan.
  const checkoutReturn = checkoutReturnSchema.parse((await searchParams).checkout);
  // Mirrors the server rules (latest plan active or expired, renewal window); the action re-checks both.
  const latest = sorted[0];
  const canRenew = latest !== undefined && (latest.status === "active" || latest.status === "expired");
  const renewal = canRenew ? renewalWindow(latest, now) : null;
  // Same rule the purchase checkout enforces under its lock (no plan yet, or the last was cancelled).
  const canPurchase = canStartPurchase(memberships, now);
  const isCurrentActive = Boolean(active);
  const progress = current ? membershipProgress(current, now) : null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">MEMBERSHIP</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">
          Your plan &amp; billing window
        </h1>
      </div>

      {checkoutReturn === "success" && (
        <p role="status" className="rounded-xl border border-volt-success/40 bg-volt-success/10 px-4 py-3 text-sm font-medium text-volt-success">
          Payment received. Your plan is activated or extended as soon as Stripe confirms it, usually within a minute. Refresh to see it.
        </p>
      )}
      {checkoutReturn === "cancelled" && (
        <p role="status" className="rounded-xl border border-volt-border bg-volt-surface px-4 py-3 text-sm font-medium text-volt-muted">
          Checkout cancelled. You were not charged.
        </p>
      )}

      {current ? (
        <section
          aria-label="Current membership"
          className="rounded-2xl border border-volt-border bg-volt-surface p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">
              CURRENT PLAN
            </span>
            <StatusBadge
              label={isCurrentActive ? "Active" : current.status.charAt(0).toUpperCase() + current.status.slice(1)}
              tone={isCurrentActive ? "success" : "muted"}
            />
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
                {isCurrentActive && progress ? formatDaysLeft(progress.daysLeft) : "Not active"}
              </p>
            </div>
          </div>

          <div className="mt-6">
            <div className="h-2 w-full overflow-hidden rounded-full bg-volt-surface-2">
              <div
                className={`h-full rounded-full ${isCurrentActive ? "bg-volt-lime" : "bg-volt-muted/40"}`}
                style={{ width: `${isCurrentActive && progress ? progress.percent : 0}%` }}
              />
            </div>
            <p className="mt-3 text-sm text-volt-muted">
              {isCurrentActive
                ? "Your plan covers class bookings starting within your active dates."
                : "Your latest plan is not currently active. Contact reception to activate or renew a plan."}
            </p>
          </div>

          {renewal && <RenewalPanel renewal={renewal} />}
          {canPurchase && <PurchasePanel />}
        </section>
      ) : (
        <section
          aria-label="No membership"
          className="rounded-2xl border border-volt-border bg-volt-surface p-8"
        >
          <h2 className="font-display text-2xl font-bold text-volt-text">No membership on file</h2>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-volt-muted">
            Get a plan to reserve spots in classes, or pay at reception and staff will add it for you.
          </p>
          {canPurchase && <PurchasePanel />}
          <Link
            href="/classes"
            className="mt-5 inline-flex min-h-11 items-center text-sm font-semibold text-volt-lime hover:underline"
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
                <StatusBadge
                  label={m.status.charAt(0).toUpperCase() + m.status.slice(1)}
                  tone={m.status === "active" ? "success" : "muted"}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function MembershipPage({ searchParams }: PageProps<"/membership">) {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-volt-surface" />}>
      <MembershipContent searchParams={searchParams} />
    </Suspense>
  );
}
