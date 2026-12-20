import type { RenewalWindow } from "@/lib/payments/renewal-window";
import { RENEWAL_WINDOW_DAYS } from "@/lib/payments/renewal-window";
import { RENEWAL_PERIOD_DAYS } from "@/lib/payments/config";
import { formatFullDate, formatTime } from "@/lib/ui/dates";
import { CheckoutButton } from "./CheckoutButton";

/**
 * Renew section of /membership. Display only: when the window is closed the button is disabled and
 * the opening date shown. The checkout action enforces the same rule server-side.
 */
export function RenewalPanel({ renewal }: { renewal: RenewalWindow }) {
  return (
    <div className="mt-6 flex flex-col gap-2 border-t border-volt-border pt-6">
      <p className="text-sm text-volt-muted">
        Renewing adds {RENEWAL_PERIOD_DAYS} days to your plan, starting from its current end date (or today if it
        has expired). Renewal is available in the last {RENEWAL_WINDOW_DAYS} days of your plan.
      </p>
      {renewal.open ? (
        <CheckoutButton kind="renewal" />
      ) : (
        <div className="flex flex-col items-start gap-2">
          <button
            type="button"
            disabled
            className="inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-full bg-volt-surface-2 px-6 text-sm font-semibold text-volt-muted"
          >
            Renew membership
          </button>
          <p role="status" className="text-sm font-medium text-volt-text">
            Renewal opens on {formatFullDate(renewal.opensAt)} at {formatTime(renewal.opensAt)}.
          </p>
        </div>
      )}
    </div>
  );
}
