"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { logout } from "@/lib/actions/auth";

export function LogoutButton({ className = "" }: { className?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogout() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await logout();
      if (!res.ok) {
        setError("Couldn't sign out. Please try again.");
        return;
      }
      router.push("/login");
      router.refresh();
    } catch {
      setError("Couldn't sign out. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={handleLogout}
        disabled={pending}
        className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-volt-border px-3.5 py-2 text-sm font-medium text-volt-muted transition-colors hover:border-volt-text/30 hover:text-volt-text disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
        </svg>
        <span>{pending ? "Signing out..." : "Sign out"}</span>
      </button>
      {error && (
        <p role="alert" className="text-xs font-medium text-volt-danger">
          {error}
        </p>
      )}
    </div>
  );
}
