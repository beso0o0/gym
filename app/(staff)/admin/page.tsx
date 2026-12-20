import Link from "next/link";
import { Suspense } from "react";
import { GateScanner } from "@/components/gate/GateScanner";
import { MemberRowActions } from "@/components/admin/MemberRowActions";
import { StatusBadge } from "@/components/StatusBadge";
import { ROLE } from "@/db/schema";
import {
  adminMembersQuerySchema,
  listAdminMembers,
  listPaymentsToReview,
  type AdminMembersQuery,
  type MemberState,
} from "@/lib/data/admin";
import type { BadgeTone } from "@/lib/ui/booking-status";
import { formatFullDate } from "@/lib/ui/dates";
import { getPortalGate } from "@/lib/ui/portal";

const STATE_TONE: Record<MemberState, BadgeTone> = {
  active: "success",
  frozen: "muted",
  expired: "danger",
  cancelled: "muted",
  none: "muted",
};

const REVIEW_LABELS: Record<string, string> = {
  membership_frozen: "Membership was frozen",
  membership_cancelled: "Membership was cancelled",
  membership_missing: "Membership not found",
  amount_mismatch: "Charged amount differs",
  already_renewed: "Already renewed by another payment",
  already_has_membership: "Member already had a plan",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function pageHref(query: AdminMembersQuery, page: number): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (page > 1) params.set("page", String(page));
  const s = params.toString();
  return s ? `/admin?${s}` : "/admin";
}

async function AdminContent({ searchParams }: { searchParams: SearchParams }) {
  // Each page enforces the role itself; the layout check alone does not protect it.
  const gate = await getPortalGate(ROLE.ADMIN);
  if (gate.status !== "ok") return null;

  const parsed = adminMembersQuerySchema.safeParse(await searchParams);
  const query: AdminMembersQuery = parsed.success ? parsed.data : {};
  const [{ rows, total, page, pageSize }, toReview] = await Promise.all([
    listAdminMembers(gate.viewer, query),
    listPaymentsToReview(gate.viewer),
  ]);
  const lastPage = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">ADMIN</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">Members &amp; gate</h1>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        {/* (A) Members */}
        <section aria-labelledby="members-heading" className="min-w-0 rounded-2xl border border-volt-border bg-volt-surface p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 id="members-heading" className="font-display text-lg font-bold text-volt-text">
              Members <span className="text-sm font-medium text-volt-muted">({total})</span>
            </h2>
            <form method="get" action="/admin" role="search" className="flex gap-2">
              <label htmlFor="member-search" className="sr-only">
                Search members by name or email
              </label>
              <input
                id="member-search"
                name="q"
                type="search"
                maxLength={100}
                defaultValue={query.q ?? ""}
                placeholder="Search name or email"
                className="min-h-11 w-56 rounded-xl border border-volt-border bg-volt-bg px-3.5 text-sm text-volt-text placeholder:text-volt-muted/80 focus:border-volt-lime focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex min-h-11 items-center rounded-full bg-volt-lime px-5 text-sm font-semibold text-volt-ink hover:bg-volt-lime-hover"
              >
                Search
              </button>
            </form>
          </div>

          {!parsed.success && (
            <p role="alert" className="mt-4 rounded-xl border border-volt-danger/40 bg-volt-danger/10 px-3.5 py-2.5 text-sm text-volt-danger">
              That search was not valid (max 100 characters, page 1–1000). Showing all members.
            </p>
          )}

          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-volt-muted">
                <tr className="border-b border-volt-border">
                  <th scope="col" className="py-2.5 pr-4 font-semibold">Member</th>
                  <th scope="col" className="py-2.5 pr-4 font-semibold">State</th>
                  <th scope="col" className="py-2.5 pr-4 font-semibold">Plan</th>
                  <th scope="col" className="py-2.5 pr-4 font-semibold">Ends</th>
                  <th scope="col" className="py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-volt-border">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-volt-muted">
                      No members match.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.userId} className="align-top">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-volt-text">{row.name}</p>
                        <p className="text-xs text-volt-muted">{row.email}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <StatusBadge label={row.state} tone={STATE_TONE[row.state]} />
                        {row.state === "frozen" && row.frozenByName && (
                          <p className="mt-1 text-xs text-volt-muted">Frozen by {row.frozenByName}</p>
                        )}
                      </td>
                      <td className="py-3 pr-4 capitalize text-volt-text">{row.plan ?? "—"}</td>
                      <td className="py-3 pr-4 text-volt-text">{row.endsAt ? formatFullDate(row.endsAt) : "—"}</td>
                      <td className="py-3 text-right">
                        <MemberRowActions
                          userId={row.userId}
                          membershipId={row.membershipId}
                          state={row.state}
                          endsAt={row.endsAt?.toISOString() ?? null}
                          memberName={row.name}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {lastPage > 1 && (
            <nav aria-label="Members pages" className="mt-4 flex items-center justify-between text-sm">
              {page > 1 ? (
                <Link href={pageHref(query, page - 1)} className="inline-flex min-h-11 items-center font-semibold text-volt-lime hover:underline">
                  ← Previous
                </Link>
              ) : (
                <span />
              )}
              <span className="text-volt-muted">
                Page {Math.min(page, lastPage)} of {lastPage}
              </span>
              {page < lastPage ? (
                <Link href={pageHref(query, page + 1)} className="inline-flex min-h-11 items-center font-semibold text-volt-lime hover:underline">
                  Next →
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </section>

        <div className="flex flex-col gap-6">
          {/* (B) Live gate scanner */}
          <section id="scanner" aria-labelledby="scanner-heading" className="rounded-2xl border border-volt-border bg-volt-surface p-5 sm:p-6">
            <h2 id="scanner-heading" className="font-display text-lg font-bold text-volt-text">
              Live gate scanner
            </h2>
            <p className="mb-4 mt-1 text-sm text-volt-muted">Sends the token to the gate endpoint, like a door device.</p>
            <GateScanner />
          </section>

          {toReview.length > 0 && (
            <section aria-labelledby="review-heading" className="rounded-2xl border border-volt-danger/40 bg-volt-surface p-5 sm:p-6">
              <h2 id="review-heading" className="font-display text-lg font-bold text-volt-text">
                Payments to review
              </h2>
              <p className="mt-1 text-sm text-volt-muted">Paid renewals that were not applied to a membership.</p>
              <ul className="mt-4 divide-y divide-volt-border">
                {toReview.map((p) => (
                  <li key={p.id} className="py-3 first:pt-0 last:pb-0">
                    <p className="text-sm font-medium text-volt-text">{p.memberName}</p>
                    <p className="text-xs text-volt-muted">
                      {(p.amount / 100).toFixed(2)} {p.currency.toUpperCase()} · {formatFullDate(p.createdAt)} ·{" "}
                      {REVIEW_LABELS[p.reviewReason ?? ""] ?? "Needs review"}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AdminPage({ searchParams }: PageProps<"/admin">) {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-volt-surface" />}>
      <AdminContent searchParams={searchParams} />
    </Suspense>
  );
}
