"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { login, register } from "@/lib/actions/auth";
import { BRAND_NAME } from "@/lib/ui/brand";
import { formatActionError } from "@/lib/ui/booking-errors";

type AuthMode = "login" | "register";

type DemoLogin = { label: string; email: string; password: string };

export function AuthForm({ mode, demos }: { mode: AuthMode; demos?: DemoLogin[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isLogin = mode === "login";

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);

    try {
      const res = isLogin
        ? await login({ email, password })
        : await register({ email, password, name });

      if (res.ok) {
        // The root page redirects to the user's portal by role, decided on the server.
        router.push("/");
        router.refresh();
        return;
      }

      if (res.error === "INTERNAL") {
        setError(formatActionError("INTERNAL"));
      } else if (res.error === "RATE_LIMITED") {
        // Says nothing about the account: unknown emails are limited the same way.
        setError(
          isLogin
            ? formatActionError("RATE_LIMITED")
            : "Too many sign-ups from this network. Please try again in an hour.",
        );
      } else if (isLogin) {
        // Every other login failure shows one generic message (never reveals whether the email exists).
        setError("Invalid email or password");
      } else if (res.error === "INVALID_INPUT") {
        setError("Check your name, email, and password (minimum 8 characters).");
      } else {
        setError("We couldn't create that account. If you already registered, sign in instead.");
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-volt-bg px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-volt-border bg-volt-surface p-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-volt-lime text-volt-ink">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-5 w-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12" />
            </svg>
          </span>
          <div>
            <p className="font-display text-sm font-bold tracking-wide text-volt-text">{BRAND_NAME.toUpperCase()}</p>
            <p className="text-xs text-volt-muted">{isLogin ? "Members & staff" : "Member portal"}</p>
          </div>
        </div>

        <h1 className="font-display text-2xl font-bold tracking-tight text-volt-text">
          {isLogin ? "Sign in to your account" : "Create your member account"}
        </h1>
        <p className="mt-1.5 text-sm text-volt-muted">
          {isLogin
            ? "View your membership and book upcoming classes."
            : "Join to browse the class schedule and manage your bookings."}
        </p>

        {isLogin && demos?.map((demo) => (
          <section key={demo.label} aria-label={`Demo ${demo.label} account`} className="mt-5 rounded-xl border border-volt-border bg-volt-bg px-3.5 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-volt-muted">Demo {demo.label} account</p>
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
              <dt className="text-volt-muted">Email</dt>
              <dd className="select-all break-all font-mono text-volt-text">{demo.email}</dd>
              <dt className="text-volt-muted">Password</dt>
              <dd className="select-all break-all font-mono text-volt-text">{demo.password}</dd>
            </dl>
          </section>
        ))}
        {!isLogin && (
          <p className="mt-5 text-sm text-volt-muted">
            This is a public demo. Other visitors can see the name you enter. Use a made-up email and password.
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4" noValidate>
          {!isLogin && (
            <div>
              <label htmlFor="auth-name" className="mb-1.5 block text-sm font-medium text-volt-text">
                Full name
              </label>
              <input
                id="auth-name"
                name="name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nour Adel"
                className="min-h-11 w-full rounded-xl border border-volt-border bg-volt-bg px-3.5 text-sm text-volt-text placeholder:text-volt-muted/80 focus:border-volt-lime focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="mb-1.5 block text-sm font-medium text-volt-text">
              Email
            </label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nour@gym.local"
              className="min-h-11 w-full rounded-xl border border-volt-border bg-volt-bg px-3.5 text-sm text-volt-text placeholder:text-volt-muted/80 focus:border-volt-lime focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1.5 block text-sm font-medium text-volt-text">
              Password
            </label>
            <input
              id="auth-password"
              name="password"
              type="password"
              autoComplete={isLogin ? "current-password" : "new-password"}
              required
              minLength={isLogin ? 1 : 8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isLogin ? "Enter your password" : "At least 8 characters"}
              className="min-h-11 w-full rounded-xl border border-volt-border bg-volt-bg px-3.5 text-sm text-volt-text placeholder:text-volt-muted/80 focus:border-volt-lime focus:outline-none"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-volt-danger/40 bg-volt-danger/10 px-3.5 py-2.5 text-sm font-medium text-volt-danger"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={pending}
            aria-busy={pending}
            className="mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-volt-lime px-6 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? (isLogin ? "Signing in..." : "Creating account...") : isLogin ? "Sign in" : "Create account"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-volt-muted">
          {isLogin ? (
            <>
              New here?{" "}
              <Link href="/register" className="inline-flex min-h-11 items-center font-semibold text-volt-lime hover:underline">
                Create an account
              </Link>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <Link href="/login" className="inline-flex min-h-11 items-center font-semibold text-volt-lime hover:underline">
                Sign in
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
