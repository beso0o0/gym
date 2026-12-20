import { RENEWAL_PERIOD_DAYS } from "@/lib/payments/config";
import { CheckoutButton } from "./CheckoutButton";

/**
 * "Get a membership" section of /membership, shown when the member may start a new plan (none yet,
 * or the last one was cancelled). Display only: the purchase action re-checks the rule.
 */
export function PurchasePanel() {
  return (
    <div className="mt-6 flex flex-col gap-2 border-t border-volt-border pt-6">
      <p className="text-sm text-volt-muted">
        A monthly plan starts as soon as your payment is confirmed and lasts {RENEWAL_PERIOD_DAYS} days.
      </p>
      <CheckoutButton kind="purchase" />
    </div>
  );
}
