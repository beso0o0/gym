---
paths:
  - "lib/auth/**"
  - "proxy.ts"
---

# Auth rules

- Auth modules are marked `import "server-only"`.
- Passwords hashed with argon2. Never log passwords, tokens, or hashes.
- Login failure always returns "invalid email or password". For an unknown email, still run a dummy hash so timing matches.
- Session token: 32 random bytes. Store only its SHA-256 hash.
- Cookie: HttpOnly, SameSite=Lax, Path=/, Secure in production, 30-day expiry.
- Expired sessions are rejected and deleted. Logout deletes the session row and clears the cookie.
- `requireRole()` is the only place role values are compared, using the schema's enum constant.
- `proxy.ts` may only do convenience redirects. It is not authorization.
