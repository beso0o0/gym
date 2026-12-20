import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { config, proxy } from "../proxy";
import { makeUser } from "./helpers";

function request(path: string, opts: { cookie?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers(opts.headers);
  if (opts.cookie) headers.set("cookie", opts.cookie);
  return new NextRequest(`http://localhost${path}`, { headers });
}

const isRedirectToLogin = (res: Response) =>
  res.status === 307 && new URL(res.headers.get("location") ?? "", "http://localhost").pathname === "/login";
const passesThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

describe("proxy (convenience redirects only)", () => {
  it("redirects to /login when the session cookie is missing or malformed", () => {
    expect(isRedirectToLogin(proxy(request("/dashboard")))).toBe(true);
    for (const bad of ["", "short", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}!`, `${"a".repeat(42)}=`]) {
      expect(isRedirectToLogin(proxy(request("/bookings", { cookie: `${SESSION_COOKIE}=${bad}` })))).toBe(true);
    }
  });

  it("lets a real session token through, and uses the same cookie name as lib/auth", async () => {
    const member = await makeUser("MEMBER");
    const { token } = await createSession(member.id);
    expect(passesThrough(proxy(request("/classes", { cookie: `${SESSION_COOKIE}=${token}` })))).toBe(true);
  });

  it("is not authorization: any well-formed value passes (pages and actions check the database)", () => {
    const forged = "A".repeat(43);
    expect(passesThrough(proxy(request("/membership", { cookie: `${SESSION_COOKIE}=${forged}` })))).toBe(true);
  });

  it("does not redirect Server Action requests; the action answers UNAUTHENTICATED itself", () => {
    const res = proxy(request("/classes", { headers: { "next-action": "abc123" } }));
    expect(passesThrough(res)).toBe(true);
  });

  it("covers the member and staff portals, not /login, /register, / or the Stripe webhook", () => {
    expect(config.matcher).toEqual([
      "/dashboard/:path*",
      "/classes/:path*",
      "/bookings/:path*",
      "/membership/:path*",
      "/check-in/:path*",
      "/trainer/:path*",
      "/admin/:path*",
    ]);
  });

  it("redirects signed-out visitors away from the staff portals too", () => {
    expect(isRedirectToLogin(proxy(request("/trainer")))).toBe(true);
    expect(isRedirectToLogin(proxy(request("/admin?q=nour")))).toBe(true);
    expect(isRedirectToLogin(proxy(request("/trainer/classes/abc")))).toBe(true);
  });
});
