import Link from "next/link";
import { MemberRowActions } from "@/components/admin/MemberRowActions";
import { StatusBadge } from "@/components/StatusBadge";
import { FreezeToggle } from "@/components/trainer/FreezeToggle";
import type { AdminMembersQuery, MemberState } from "@/lib/data/admin";
import type { StaffPageData } from "@/lib/data/staff";
import type { BadgeTone } from "@/lib/ui/booking-status";
import { formatFullDate } from "@/lib/ui/dates";

const STATE_TONE: Record<MemberState, BadgeTone> = {
  active: "success",
  frozen: "muted",
  expired: "danger",
  cancelled: "muted",
  none: "muted",
};

function pageHref(query: AdminMembersQuery, page: number): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (page > 1) params.set("page", String(page));
  const s = params.toString();
  return s ? `/staff?${s}#members` : "/staff#members";
}

const th = "py-2.5 pr-4 font-semibold";
const td = "py-3 pr-4";

/**
 * Members search, table and pagination for /staff. The server loaded either the admin table
 * (mode "admin": email, plan, "Frozen by", every action) or the freeze desk (mode "desk": name,
 * state, end date, Freeze / Unfreeze only). The actions re-check the role on the server.
 */
export function MembersSection({
  members,
  query,
  invalidQuery,
}: {
  members: StaffPageData["members"];
  query: AdminMembersQuery;
  invalidQuery: boolean;
}) {
  const lastPage = Math.max(1, Math.ceil(members.total / members.pageSize));
  const colSpan = members.mode === "admin" ? 5 : 4;

  return (
    <section id="members" aria-labelledby="members-heading" className="min-w-0 rounded-2xl border border-volt-border bg-volt-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="members-heading" className="font-display text-lg font-bold text-volt-text">
          Members <span className="text-sm font-medium text-volt-muted">({members.total})</span>
        </h2>
        <form method="get" action="/staff#members" role="search" className="flex gap-2">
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

      {invalidQuery && (
        <p role="alert" className="mt-4 rounded-xl border border-volt-danger/40 bg-volt-danger/10 px-3.5 py-2.5 text-sm text-volt-danger">
          That search was not valid (max 100 characters, page 1–1000). Showing all members.
        </p>
      )}

      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[28rem] text-left text-sm">
          <thead className="text-xs uppercase tracking-wider text-volt-muted">
            <tr className="border-b border-volt-border">
              <th scope="col" className={th}>Member</th>
              <th scope="col" className={th}>State</th>
              {members.mode === "admin" && <th scope="col" className={th}>Plan</th>}
              <th scope="col" className={th}>Ends</th>
              <th scope="col" className="py-2.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-volt-border">
            {members.rows.length === 0 && (
              <tr>
                <td colSpan={colSpan} className="py-6 text-center text-volt-muted">
                  No members match.
                </td>
              </tr>
            )}
            {members.mode === "admin"
              ? members.rows.map((row) => (
                  <tr key={row.userId} className="align-top">
                    <td className={td}>
                      <p className="font-medium text-volt-text">{row.name}</p>
                      <p className="text-xs text-volt-muted">{row.email}</p>
                    </td>
                    <td className={td}>
                      <StatusBadge label={row.state} tone={STATE_TONE[row.state]} />
                      {row.state === "frozen" && row.frozenByName && (
                        <p className="mt-1 text-xs text-volt-muted">Frozen by {row.frozenByName}</p>
                      )}
                    </td>
                    <td className={`${td} capitalize text-volt-text`}>{row.plan ?? "—"}</td>
                    <td className={`${td} text-volt-text`}>{row.endsAt ? formatFullDate(row.endsAt) : "—"}</td>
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
              : members.rows.map((row) => (
                  <tr key={row.userId} className="align-top">
                    <td className={`${td} font-medium text-volt-text`}>{row.name}</td>
                    <td className={td}>
                      <StatusBadge label={row.state} tone={STATE_TONE[row.state]} />
                    </td>
                    <td className={`${td} text-volt-text`}>{row.endsAt ? formatFullDate(row.endsAt) : "—"}</td>
                    <td className="py-3 text-right">
                      <FreezeToggle membershipId={row.membershipId} state={row.state} memberName={row.name} />
                    </td>
                  </tr>
                ))}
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
  );
}
