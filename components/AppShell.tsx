"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { SessionUser } from "@/lib/auth";
import { LogoutButton } from "./LogoutButton";

const NAV_ITEMS = [
  {
    href: "/dashboard",
    label: "Dashboard",
    icon: (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    href: "/classes",
    label: "Class schedule",
    icon: (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <rect x="3" y="4" width="18" height="17" rx="2" />
        <path strokeLinecap="round" d="M8 2v4M16 2v4M3 10h18" />
      </svg>
    ),
  },
  {
    href: "/bookings",
    label: "My bookings",
    icon: (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path strokeLinecap="round" strokeLinejoin="round" d="m9 12 2 2 4-4" />
      </svg>
    ),
  },
  {
    href: "/membership",
    label: "Membership",
    icon: (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <rect x="2" y="5" width="20" height="14" rx="2" />
        <path strokeLinecap="round" d="M2 10h20" />
      </svg>
    ),
  },
] as const;

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AppShell({ user, children }: { user: SessionUser; children: ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = (
    <nav aria-label="Main navigation" className="flex flex-col gap-1">
      {NAV_ITEMS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileOpen(false)}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-11 items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
              active
                ? "bg-volt-surface-2 text-volt-text"
                : "text-volt-muted hover:bg-volt-surface-2/60 hover:text-volt-text"
            }`}
          >
            <span className={active ? "text-volt-lime" : "text-volt-muted"}>{item.icon}</span>
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  const userFooter = (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 rounded-xl border border-volt-border bg-volt-surface p-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-volt-surface-2 text-xs font-semibold text-volt-text">
          {initialsFor(user.name)}
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-volt-text">{user.name}</p>
          <p className="text-xs text-volt-muted">Member</p>
        </div>
      </div>
      <LogoutButton className="w-full" />
    </div>
  );

  return (
    <div className="min-h-screen bg-volt-bg text-volt-text lg:flex">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-volt-border bg-volt-bg/95 px-4 py-3 backdrop-blur lg:hidden">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-volt-lime text-volt-ink">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12" />
            </svg>
          </span>
          <span className="font-display text-base font-bold tracking-tight text-volt-text">VOLT GYM</span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-volt-border bg-volt-surface text-volt-text"
        >
          {mobileOpen ? (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
              <path strokeLinecap="round" d="M6 6l12 12M18 6 6 18" />
            </svg>
          ) : (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
              <path strokeLinecap="round" d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          )}
        </button>
      </header>

      {/* Mobile slide-down nav */}
      {mobileOpen && (
        <div className="border-b border-volt-border bg-volt-bg px-4 py-4 lg:hidden">
          {navLinks}
          <div className="mt-4 border-t border-volt-border pt-4">{userFooter}</div>
        </div>
      )}

      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-volt-border bg-volt-bg px-4 py-6 lg:sticky lg:top-0 lg:flex lg:h-screen">
        <div>
          <Link href="/dashboard" className="mb-8 flex items-center gap-2.5 px-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-volt-lime text-volt-ink">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12" />
              </svg>
            </span>
            <span className="font-display text-base font-bold tracking-tight text-volt-text">VOLT GYM</span>
          </Link>
          {navLinks}
        </div>
        {userFooter}
      </aside>

      {/* Main content */}
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
