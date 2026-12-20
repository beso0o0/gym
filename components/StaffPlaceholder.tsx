import Link from "next/link";
import type { SessionUser } from "@/lib/auth";
import { homePathFor } from "@/lib/ui/portal";
import { LogoutButton } from "./LogoutButton";

/**
 * Shown when a signed-in user opens another role's portal (e.g. a TRAINER on /dashboard or a
 * MEMBER on /admin). Links to their own portal. Rendering this is UX, not authorization: every
 * page and action checks the role on the server.
 */
export function StaffPlaceholder({ user }: { user: SessionUser | null }) {
  const home = user ? homePathFor(user) : "/login";
  return (
    <div className="flex min-h-screen items-center justify-center bg-volt-bg px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-volt-border bg-volt-surface p-8 text-center">
        <div className="mx-auto mb-5 flex h-11 w-11 items-center justify-center rounded-xl bg-volt-lime text-volt-ink">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-5 w-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12" />
          </svg>
        </div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-volt-lime">
          {user?.role ?? "SIGNED OUT"} ACCOUNT
        </p>
        <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-volt-text">
          This area belongs to another portal
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-volt-muted">
          {user ? `Signed in as ${user.name}. ` : ""}
          Each role has its own portal. Head back to yours to continue.
        </p>
        <div className="mt-6 flex flex-col gap-3">
          <Link
            href={home}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-volt-lime px-6 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover"
          >
            Go to your portal
          </Link>
          <LogoutButton className="w-full" />
        </div>
      </div>
    </div>
  );
}
