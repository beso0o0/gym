import { NextResponse, type NextRequest } from "next/server";

// Duplicated from lib/auth/session.ts on purpose: the proxy must stay free of DB imports.
// tests/proxy.test.ts checks that a real session token passes this pattern.
const SESSION_COOKIE = "session";
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Convenience redirect only: sends visitors without a syntactically valid session cookie
 * from member pages to /login. Not authorization — every page and action enforces
 * requireUser() / requireRole() against the database.
 */
export function proxy(request: NextRequest) {
  // Server Actions are POSTs to the page's own URL, so this matcher also sees them. Let them
  // through: the action checks the session itself and answers UNAUTHENTICATED, which the UI
  // understands. A redirect here would hand the client an unexpected response instead.
  if (request.headers.has("next-action")) return NextResponse.next();

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token || !SESSION_TOKEN_PATTERN.test(token)) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/classes/:path*",
    "/bookings/:path*",
    "/membership/:path*",
    "/check-in/:path*",
    "/trainer/:path*",
    "/admin/:path*",
  ],
};
