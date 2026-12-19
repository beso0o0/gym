import type { SessionUser } from "@/lib/auth";
import { LogoutButton } from "./LogoutButton";

export function StaffPlaceholder({ user }: { user: SessionUser | null }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-volt-bg px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-volt-border bg-volt-surface p-8 text-center">
        <div className="mx-auto mb-5 flex h-11 w-11 items-center justify-center rounded-xl bg-volt-lime text-volt-ink">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-5 w-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12" />
          </svg>
        </div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-volt-lime">
          {user?.role ?? "STAFF"} ACCOUNT
        </p>
        <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-volt-text">
          Staff area coming soon
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-volt-muted">
          {user ? `Signed in as ${user.name}. ` : ""}
          The trainer and admin portal is planned for a later release. Member routes are reserved for member accounts.
        </p>
        <div className="mt-6 flex justify-center">
          <LogoutButton className="w-full" />
        </div>
      </div>
    </div>
  );
}
