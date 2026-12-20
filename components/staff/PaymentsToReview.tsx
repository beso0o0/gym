import type { PaymentToReview } from "@/lib/data/admin";
import { formatFullDate } from "@/lib/ui/dates";

const REVIEW_LABELS: Record<string, string> = {
  membership_frozen: "Membership was frozen",
  membership_cancelled: "Membership was cancelled",
  membership_missing: "Membership not found",
  amount_mismatch: "Charged amount differs",
  already_renewed: "Already renewed by another payment",
  already_has_membership: "Member already had a plan",
};

/** ADMIN only: the page passes data only when the server loaded it for an ADMIN. */
export function PaymentsToReview({ payments }: { payments: PaymentToReview[] }) {
  return (
    <section aria-labelledby="review-heading" className="rounded-2xl border border-volt-danger/40 bg-volt-surface p-5 sm:p-6">
      <h2 id="review-heading" className="font-display text-lg font-bold text-volt-text">
        Payments to review
      </h2>
      <p className="mt-1 text-sm text-volt-muted">Paid renewals that were not applied to a membership.</p>
      {payments.length === 0 ? (
        <p className="mt-4 text-sm text-volt-muted">Nothing to review.</p>
      ) : (
        <ul className="mt-4 divide-y divide-volt-border">
          {payments.map((p) => (
            <li key={p.id} className="py-3 first:pt-0 last:pb-0">
              <p className="text-sm font-medium text-volt-text">{p.memberName}</p>
              <p className="text-xs text-volt-muted">
                {(p.amount / 100).toFixed(2)} {p.currency.toUpperCase()} · {formatFullDate(p.createdAt)} ·{" "}
                {REVIEW_LABELS[p.reviewReason ?? ""] ?? "Needs review"}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
