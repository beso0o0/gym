import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "session";
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Convenience redirect only: sends visitors without a syntactically valid session cookie
 * from member pages to /login. Not authorization — every page and action enforces
 * requireUser() / requireRole() against the database.
 */
export function proxy(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token || !SESSION_TOKEN_PATTERN.test(token)) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/classes/:path*", "/bookings/:path*", "/membership/:path*"],
};
