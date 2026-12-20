"use client";

import { startTransition, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatActionError, isSignedOutError, NETWORK_RETRY_MESSAGE } from "@/lib/ui/booking-errors";
import { issueCheckInCode, type CheckInCode } from "./actions";

/** Fetch a new code this long before the current one expires. */
const REFRESH_BEFORE_MS = 10_000;

export function CheckInQr() {
  const router = useRouter();
  const [code, setCode] = useState<CheckInCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const loading = useRef(false);
  // After a failed refresh, stop the per-second auto-refresh until the user retries or the page
  // becomes visible again, so a failing server is not hit every second.
  const autoRefreshPaused = useRef(false);

  const load = useCallback(() => {
    if (loading.current) return;
    loading.current = true;
    autoRefreshPaused.current = false;
    startTransition(async () => {
      try {
        const res = await issueCheckInCode();
        if (res.ok) {
          setCode(res.data);
          setError(null);
        } else if (isSignedOutError(res.error)) {
          router.push("/login");
        } else {
          autoRefreshPaused.current = true;
          setError(formatActionError(res.error));
        }
      } catch {
        autoRefreshPaused.current = true;
        setError(NETWORK_RETRY_MESSAGE);
      } finally {
        loading.current = false;
      }
    });
  }, [router]);

  // First code on mount.
  useEffect(() => {
    load();
  }, [load]);

  // Countdown, and refresh shortly before expiry.
  useEffect(() => {
    if (!code) return;
    const expiresAt = new Date(code.expiresAt).getTime();
    const tick = () => {
      const left = expiresAt - Date.now();
      setSecondsLeft(Math.max(0, Math.ceil(left / 1000)));
      if (left <= REFRESH_BEFORE_MS && !autoRefreshPaused.current) load();
    };
    tick();
    const id = window.setInterval(tick, 1_000);
    return () => window.clearInterval(id);
  }, [code, load]);

  // Phones suspend timers in the background: refresh when the page becomes visible again.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (!code || new Date(code.expiresAt).getTime() - Date.now() <= REFRESH_BEFORE_MS) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [code, load]);

  const expired = code !== null && secondsLeft === 0;

  async function copyToken() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.token);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
    window.setTimeout(() => setCopied("idle"), 2_000);
  }

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="flex h-72 w-72 items-center justify-center rounded-2xl bg-white p-3 sm:h-80 sm:w-80">
        {code && !expired ? (
          // eslint-disable-next-line @next/next/no-img-element -- server-generated data URL, nothing to optimise
          <img src={code.qr} alt="Your check-in QR code" className="h-full w-full" />
        ) : (
          <div aria-hidden="true" className="h-full w-full animate-pulse rounded-xl bg-neutral-200" />
        )}
      </div>

      {code && !expired && (
        <button
          type="button"
          onClick={copyToken}
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-volt-border px-5 text-sm font-semibold text-volt-text transition-colors hover:border-volt-lime"
        >
          {copied === "copied" ? "Token copied" : copied === "failed" ? "Copy failed" : "Copy token"}
        </button>
      )}

      <p aria-live="polite" className="text-sm text-volt-muted">
        {code && !expired
          ? `Refreshes automatically · valid for ${secondsLeft}s`
          : error
            ? null
            : "Generating your code..."}
      </p>

      {error && (
        <div className="flex flex-col items-center gap-3">
          <p role="alert" className="text-sm font-medium text-volt-danger">
            {error}
          </p>
          <button
            type="button"
            onClick={load}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-volt-lime px-5 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-lime-hover"
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
