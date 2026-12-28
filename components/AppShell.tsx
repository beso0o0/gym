"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { BRAND_NAME } from "@/lib/ui/brand";
import { LogoutButton } from "./LogoutButton";

const MEMBER_NAV = [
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
    href: "/check-in",
    label: "Check-in",
    icon: (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <path strokeLinecap="round" d="M14 14h3v3M21 14v.01M14 21h.01M17.5 17.5H21V21h-3.5z" />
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

const CALENDAR_ICON = (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
    <rect x="3" y="4" width="18" height="17" rx="2" />
    <path strokeLinecap="round" d="M8 2v4M16 2v4M3 10h18" />
  </svg>
);

type NavItem = { href: string; label: string; icon: ReactNode };

export type Portal = "member" | "staff";

/** Chosen by each portal's server layout; the client never compares roles. One nav for all staff. */
const PORTALS: Record<Portal, { home: string; roleLabel: string; nav: readonly NavItem[] }> = {
  member: { home: "/dashboard", roleLabel: "Member", nav: MEMBER_NAV },
  staff: { home: "/staff", roleLabel: "Staff", nav: [{ href: "/staff", label: "Staff desk", icon: CALENDAR_ICON }] },
};

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Takes only the display name, the portal and an optional label chosen by the server layout:
 * nothing else about the user needs to reach the browser.
 */
export function AppShell({
  userName,
  portal = "member",
  roleLabel: roleLabelOverride,
  children,
}: {
  userName: string;
  portal?: Portal;
  roleLabel?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const { home, roleLabel: defaultRoleLabel, nav } = PORTALS[portal];
  const roleLabel = roleLabelOverride ?? defaultRoleLabel;
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = (
    <nav aria-label="Main navigation" className="flex flex-col gap-1">
      {nav.map((item) => {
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
          {initialsFor(userName)}
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-volt-text">{userName}</p>
          <p className="text-xs text-volt-muted">{roleLabel}</p>
        </div>
      </div>
      <LogoutButton className="w-full" />
    </div>
  );

  return (
    <div className="min-h-screen bg-volt-bg text-volt-text lg:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-volt-lime focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-volt-ink"
      >
        Skip to content
      </a>
      {/* Mobile top bar. The menu lives inside the sticky header, so it opens in view at any scroll position. */}
      <header className="sticky top-0 z-30 border-b border-volt-border bg-volt-bg/95 backdrop-blur lg:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <Link href={home} className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-volt-lime text-volt-ink">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12" />
              </svg>
            </span>
            <span className="font-display text-base font-bold tracking-tight text-volt-text">{BRAND_NAME.toUpperCase()}</span>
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
        </div>
        {mobileOpen && (
          <div className="absolute inset-x-0 top-full max-h-[calc(100dvh-100%)] overflow-y-auto border-b border-volt-border bg-volt-bg px-4 py-4">
            {navLinks}
            <div className="mt-4 border-t border-volt-border pt-4">{userFooter}</div>
          </div>
        )}
      </header>

      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-volt-border bg-volt-bg px-4 py-6 lg:sticky lg:top-0 lg:flex lg:h-screen">
        <div>
          <Link href={home} className="mb-8 flex items-center gap-2.5 px-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-volt-lime text-volt-ink">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12" />
              </svg>
            </span>
            <span className="font-display text-base font-bold tracking-tight text-volt-text">{BRAND_NAME.toUpperCase()}</span>
          </Link>
          {navLinks}
        </div>
        {userFooter}
      </aside>

      {/* Main content */}
      <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none sm:px-8 sm:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
