import type { BadgeTone } from "@/lib/ui/booking-status";

const TONES: Record<BadgeTone, string> = {
  success: "bg-volt-success/15 text-volt-success",
  muted: "bg-volt-surface-2 text-volt-muted",
  danger: "bg-volt-danger/15 text-volt-danger",
};

export function StatusBadge({ label, tone }: { label: string; tone: BadgeTone }) {
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}>
      {label}
    </span>
  );
}
