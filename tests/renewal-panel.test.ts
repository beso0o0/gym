import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RenewalPanel } from "@/app/(member)/membership/RenewalPanel";
import { formatFullDate, formatTime } from "@/lib/ui/dates";

describe("/membership renewal panel", () => {
  it("window closed: the Renew button is disabled and the opening date is shown", () => {
    const opensAt = new Date("2027-01-12T16:30:00Z");
    const html = renderToStaticMarkup(createElement(RenewalPanel, { renewal: { open: false, opensAt } }));

    expect(html).toContain(`Renewal opens on ${formatFullDate(opensAt)} at ${formatTime(opensAt)}.`);
    expect(html).toContain("2027");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Renew membership<\/button>/);
  });
});
