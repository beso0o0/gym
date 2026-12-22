// Test stand-in for `next/headers` (aliased in vitest.config.ts).
// Each simulated request runs with its own cookie jar via AsyncLocalStorage, so tests can
// run actions as different users in parallel.
import { AsyncLocalStorage } from "node:async_hooks";

export type CookieOptions = {
  httpOnly?: boolean;
  sameSite?: boolean | "lax" | "strict" | "none";
  path?: string;
  secure?: boolean;
  expires?: Date;
  maxAge?: number;
};

export class CookieJar {
  /** Client IP of this simulated browser, as the trusted proxy would report it. Unset = unknown. */
  ip?: string;
  private readonly store = new Map<string, { value: string; options: CookieOptions }>();
  /** Options of the most recent set() per cookie, for asserting cookie flags. */
  readonly lastSet = new Map<string, { value: string; options: CookieOptions }>();

  get(name: string) {
    const c = this.store.get(name);
    return c ? { name, value: c.value } : undefined;
  }
  has(name: string) {
    return this.store.has(name);
  }
  getAll() {
    return [...this.store.entries()].map(([name, c]) => ({ name, value: c.value }));
  }
  set(name: string, value: string, options: CookieOptions = {}) {
    this.lastSet.set(name, { value, options });
    if (options.maxAge === 0 || value === "") this.store.delete(name);
    else this.store.set(name, { value, options });
  }
  delete(name: string) {
    this.store.delete(name);
  }
}

const requestJar = new AsyncLocalStorage<CookieJar>();

/** Runs fn as one simulated request with the given cookie jar. */
export function withCookies<T>(jar: CookieJar, fn: () => Promise<T>): Promise<T> {
  return requestJar.run(jar, fn);
}

export async function cookies(): Promise<CookieJar> {
  const jar = requestJar.getStore();
  if (!jar) throw new Error("cookies() called outside withCookies() in a test");
  return jar;
}

/** Request headers of a simulated same-origin Server Action call. */
export const TEST_ORIGIN = "http://localhost";

export async function headers(): Promise<Headers> {
  const ip = requestJar.getStore()?.ip;
  return new Headers({ origin: TEST_ORIGIN, ...(ip ? { "x-forwarded-for": ip } : {}) });
}
