import Link from "next/link";
import { Suspense } from "react";
import { GateScanner } from "@/components/gate/GateScanner";
import { StatusBadge } from "@/components/StatusBadge";
import { FreezeToggle } from "@/components/trainer/FreezeToggle";
import { TrainerClassCard } from "@/components/trainer/TrainerClassCard";
import { ROLE } from "@/db/schema";
import {
  adminMembersQuerySchema,
  listFreezeDeskMembers,
  type AdminMembersQuery,
  type MemberState,
} from "@/lib/data/admin";
import { listTrainerClasses, TRAINER_PAST_CLASSES_LIMIT } from "@/lib/data/trainer";
import { SCHEDULE_HORIZON_DAYS } from "@/lib/data/classes";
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

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function pageHref(query: AdminMembersQuery, page: number): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (page > 1) params.set("page", String(page));
  const s = params.toString();
  return s ? `/trainer?${s}#members` : "/trainer#members";
}

async function TrainerContent({ searchParams }: { searchParams: SearchParams }) {
  // Each page enforces the role itself; the layout check alone does not protect it.
  const gate = await getPortalGate(ROLE.TRAINER);
  if (gate.status !== "ok") return null;

  // Same search schema and pagination as /admin. A bad value shows a notice and the full list.
  const parsed = adminMembersQuerySchema.safeParse(await searchParams);
  const query: AdminMembersQuery = parsed.success ? parsed.data : {};
  const [{ upcoming, past }, members] = await Promise.all([
    listTrainerClasses(gate.viewer),
    listFreezeDeskMembers(gate.viewer, query),
  ]);
  const lastPage = Math.max(1, Math.ceil(members.total / members.pageSize));

  return (
    <div className="flex flex-col gap-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">TRAINER</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-volt-text">My classes</h1>
      </div>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-8">
          <section aria-labelledby="upcoming-heading" className="flex flex-col gap-4">
            <h2 id="upcoming-heading" className="font-display text-lg font-bold text-volt-text">
              Upcoming · next {SCHEDULE_HORIZON_DAYS} days
            </h2>
            {upcoming.length === 0 ? (
              <p className="rounded-2xl border border-volt-border bg-volt-surface p-6 text-sm text-volt-muted">
                No classes scheduled in the next {SCHEDULE_HORIZON_DAYS} days.
              </p>
            ) : (
              upcoming.map((cls) => <TrainerClassCard key={cls.id} cls={cls} />)
            )}
          </section>

          {past.length > 0 && (
            <section aria-labelledby="past-heading" className="flex flex-col gap-4">
              <h2 id="past-heading" className="font-display text-lg font-bold text-volt-text">
                Recent · last {TRAINER_PAST_CLASSES_LIMIT}
              </h2>
              {past.map((cls) => (
                <TrainerClassCard key={cls.id} cls={cls} />
              ))}
            </section>
          )}

          {/* Freeze desk: freeze / unfreeze only. Renew, add plan and payments stay on /admin. */}
          <section id="members" aria-labelledby="members-heading" className="min-w-0 rounded-2xl border border-volt-border bg-volt-surface p-5 sm:p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <h2 id="members-heading" className="font-display text-lg font-bold text-volt-text">
                Members <span className="text-sm font-medium text-volt-muted">({members.total})</span>
              </h2>
              <form method="get" action="/trainer#members" role="search" className="flex gap-2">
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
              <table className="w-full min-w-[28rem] text-left text-sm">
                <thead className="text-xs uppercase tracking-wider text-volt-muted">
                  <tr className="border-b border-volt-border">
                    <th scope="col" className="py-2.5 pr-4 font-semibold">Member</th>
                    <th scope="col" className="py-2.5 pr-4 font-semibold">State</th>
                    <th scope="col" className="py-2.5 pr-4 font-semibold">Ends</th>
                    <th scope="col" className="py-2.5 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-volt-border">
                  {members.rows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-volt-muted">
                        No members match.
                      </td>
                    </tr>
                  ) : (
                    members.rows.map((row) => (
                      <tr key={row.userId} className="align-top">
                        <td className="py-3 pr-4 font-medium text-volt-text">{row.name}</td>
                        <td className="py-3 pr-4">
                          <StatusBadge label={row.state} tone={STATE_TONE[row.state]} />
                        </td>
                        <td className="py-3 pr-4 text-volt-text">{row.endsAt ? formatFullDate(row.endsAt) : "—"}</td>
                        <td className="py-3 text-right">
                          <FreezeToggle membershipId={row.membershipId} state={row.state} memberName={row.name} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {lastPage > 1 && (
              <nav aria-label="Members pages" className="mt-4 flex items-center justify-between text-sm">
                {members.page > 1 ? (
                  <Link href={pageHref(query, members.page - 1)} className="inline-flex min-h-11 items-center font-semibold text-volt-lime hover:underline">
                    ← Previous
                  </Link>
                ) : (
                  <span />
                )}
                <span className="text-volt-muted">
                  Page {Math.min(members.page, lastPage)} of {lastPage}
                </span>
                {members.page < lastPage ? (
                  <Link href={pageHref(query, members.page + 1)} className="inline-flex min-h-11 items-center font-semibold text-volt-lime hover:underline">
                    Next →
                  </Link>
                ) : (
                  <span />
                )}
              </nav>
            )}
          </section>
        </div>

        {/* Gate scanner: check-in only. */}
        <section id="scanner" aria-labelledby="scanner-heading" className="order-first h-fit rounded-2xl border border-volt-border bg-volt-surface p-5 sm:p-6 xl:order-none">
          <h2 id="scanner-heading" className="font-display text-lg font-bold text-volt-text">
            Gate scanner
          </h2>
          <p className="mb-4 mt-1 text-sm text-volt-muted">Paste a member&apos;s check-in token to let them in.</p>
          <GateScanner />
        </section>
      </div>
    </div>
  );
}

export default function TrainerPage({ searchParams }: PageProps<"/trainer">) {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-volt-surface" />}>
      <TrainerContent searchParams={searchParams} />
    </Suspense>
  );
}
