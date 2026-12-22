import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { users } from "@/db/schema";
import { login, register } from "@/lib/actions/auth";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { ipRateBucket } from "@/lib/gate/client-ip";
import { getRedis } from "@/lib/redis/client";
import { createMemoryLimiter } from "@/lib/redis/memory-limit";
import {
  LOGIN_FAILURE_LIMIT,
  LOGIN_IP_LIMIT,
  LOGIN_RATE_WINDOW_MS,
  loginFailureKey,
  loginIpKey,
  REGISTER_IP_LIMIT,
  REGISTER_RATE_WINDOW_MS,
  registerIpKey,
  resetMemoryLimiterForTests,
} from "@/lib/redis/rate-limit";
import { anonymous, as, makeUser, PASSWORD } from "./helpers";
import { withRedisDown } from "./support/redis";

// The real argon2 functions, wrapped so tests can prove a limited request never reaches them.
vi.mock("@/lib/auth/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/password")>();
  return { hashPassword: vi.fn(actual.hashPassword), verifyPassword: vi.fn(actual.verifyPassword) };
});

const RATE_LIMITED = { ok: false, error: "RATE_LIMITED" };
const INVALID = { ok: false, error: "INVALID_CREDENTIALS" };
const HOME = "203.0.113.7";
const ELSEWHERE = "198.51.100.9";

const tryLogin = (ip: string | undefined, email: string, password: string) =>
  as(anonymous(ip), () => login({ email, password }));
let signUps = 0;
const tryRegister = (ip: string | undefined) =>
  as(anonymous(ip), () => register({ email: `new-${signUps++}@example.test`, password: PASSWORD, name: "New" }));

/** As if `count` attempts had already been made in a window that is still open. */
const alreadyCounted = (key: string, count: number, windowMs: number) =>
  getRedis().set(key, String(count), "PX", windowMs);

/** Ends the key's window now, after checking it had an expiry at all. */
async function endWindow(key: string, windowMs: number) {
  const ttl = await getRedis().pttl(key);
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(windowMs);
  await getRedis().pexpire(key, 1);
  await vi.waitFor(async () => expect(await getRedis().exists(key)).toBe(0));
}

beforeEach(() => {
  resetMemoryLimiterForTests();
  vi.mocked(hashPassword).mockClear();
  vi.mocked(verifyPassword).mockClear();
});

describe("login: failures per IP + email", () => {
  it("after 5 failures even the right password is refused, without argon2; the window then resets", async () => {
    const user = await makeUser("MEMBER");
    for (let i = 0; i < LOGIN_FAILURE_LIMIT; i++) expect(await tryLogin(HOME, user.email, "wrong")).toEqual(INVALID);
    expect(verifyPassword).toHaveBeenCalledTimes(LOGIN_FAILURE_LIMIT);

    expect(await tryLogin(HOME, user.email, PASSWORD)).toEqual(RATE_LIMITED);
    expect(verifyPassword).toHaveBeenCalledTimes(LOGIN_FAILURE_LIMIT);

    await endWindow(loginFailureKey(HOME, user.email), LOGIN_RATE_WINDOW_MS);
    expect(await tryLogin(HOME, user.email, PASSWORD)).toMatchObject({ ok: true });
  });

  it("a shared demo account limited from one IP still works from another", async () => {
    const demo = await makeUser("MEMBER", "demo");
    for (let i = 0; i <= LOGIN_FAILURE_LIMIT; i++) await tryLogin(HOME, demo.email, "wrong");
    expect(await tryLogin(HOME, demo.email, PASSWORD)).toEqual(RATE_LIMITED);
    expect(await tryLogin(ELSEWHERE, demo.email, PASSWORD)).toMatchObject({ ok: true });
  });

  it("successful logins do not use up the limit, and a success forgets earlier failures", async () => {
    const user = await makeUser("MEMBER");
    for (let i = 0; i < LOGIN_FAILURE_LIMIT + 2; i++) {
      expect(await tryLogin(HOME, user.email, PASSWORD)).toMatchObject({ ok: true });
    }
    for (let i = 0; i < LOGIN_FAILURE_LIMIT - 1; i++) await tryLogin(HOME, user.email, "wrong");
    expect(await tryLogin(HOME, user.email, PASSWORD)).toMatchObject({ ok: true });
    for (let i = 0; i < LOGIN_FAILURE_LIMIT; i++) expect(await tryLogin(HOME, user.email, "wrong")).toEqual(INVALID);
  });

  it("parallel guesses cannot slip past: argon2 runs at most 5 times", async () => {
    const user = await makeUser("MEMBER");
    const results = await Promise.all(Array.from({ length: 15 }, () => tryLogin(HOME, user.email, "wrong")));
    expect(results.filter((r) => !r.ok && r.error === "INVALID_CREDENTIALS")).toHaveLength(LOGIN_FAILURE_LIMIT);
    expect(results.filter((r) => !r.ok && r.error === "RATE_LIMITED")).toHaveLength(15 - LOGIN_FAILURE_LIMIT);
    expect(verifyPassword).toHaveBeenCalledTimes(LOGIN_FAILURE_LIMIT);
  });

  it("an unknown email is limited exactly like a real one", async () => {
    for (let i = 0; i < LOGIN_FAILURE_LIMIT; i++) expect(await tryLogin(HOME, "nobody@example.test", "x")).toEqual(INVALID);
    expect(await tryLogin(HOME, "nobody@example.test", "x")).toEqual(RATE_LIMITED);
  });
});

describe("login: all attempts per IP", () => {
  it("the 30th attempt is allowed, the 31st refused without argon2; other IPs unaffected; resets", async () => {
    const user = await makeUser("MEMBER");
    await alreadyCounted(loginIpKey(HOME), LOGIN_IP_LIMIT - 1, LOGIN_RATE_WINDOW_MS);
    expect(await tryLogin(HOME, user.email, PASSWORD)).toMatchObject({ ok: true });
    vi.mocked(verifyPassword).mockClear();

    expect(await tryLogin(HOME, user.email, PASSWORD)).toEqual(RATE_LIMITED);
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(await tryLogin(ELSEWHERE, user.email, PASSWORD)).toMatchObject({ ok: true });

    await endWindow(loginIpKey(HOME), LOGIN_RATE_WINDOW_MS);
    expect(await tryLogin(HOME, user.email, PASSWORD)).toMatchObject({ ok: true });
  });

  it("visitors whose IP is unknown share one bucket instead of being unlimited", async () => {
    const user = await makeUser("MEMBER");
    await alreadyCounted(loginIpKey("unknown"), LOGIN_IP_LIMIT, LOGIN_RATE_WINDOW_MS);
    expect(await tryLogin(undefined, user.email, PASSWORD)).toEqual(RATE_LIMITED);
    expect(await tryLogin("not-an-ip", user.email, PASSWORD)).toEqual(RATE_LIMITED);
  });
});

describe("register: attempts per IP", () => {
  it("the 30th is allowed, the 31st refused without argon2 or a new user; other IPs unaffected; resets", async () => {
    await alreadyCounted(registerIpKey(HOME), REGISTER_IP_LIMIT - 1, REGISTER_RATE_WINDOW_MS);
    expect(await tryRegister(HOME)).toMatchObject({ ok: true });
    vi.mocked(hashPassword).mockClear();

    expect(await tryRegister(HOME)).toEqual(RATE_LIMITED);
    expect(hashPassword).not.toHaveBeenCalled();
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await tryRegister(ELSEWHERE)).toMatchObject({ ok: true });

    await endWindow(registerIpKey(HOME), REGISTER_RATE_WINDOW_MS);
    expect(await tryRegister(HOME)).toMatchObject({ ok: true });
  });
});

describe("Redis down: counted in memory, never unlimited", () => {
  it("login failures, logins per IP and sign-ups are all still limited, without argon2", async () => {
    const user = await makeUser("MEMBER");
    vi.mocked(hashPassword).mockClear();
    await withRedisDown(async () => {
      for (let i = 0; i < LOGIN_FAILURE_LIMIT; i++) expect(await tryLogin(HOME, user.email, "wrong")).toEqual(INVALID);
      expect(await tryLogin(HOME, user.email, PASSWORD)).toEqual(RATE_LIMITED);
      expect(await tryLogin(ELSEWHERE, user.email, PASSWORD)).toMatchObject({ ok: true });

      // 6 attempts used at HOME so far; the rest use other emails, so only the IP limit can stop them.
      const others = Array.from({ length: LOGIN_IP_LIMIT - 6 }, (_, i) => tryLogin(HOME, `x${i}@example.test`, "x"));
      expect((await Promise.all(others)).every((r) => !r.ok && r.error === "INVALID_CREDENTIALS")).toBe(true);
      vi.mocked(verifyPassword).mockClear();
      expect(await tryLogin(HOME, "last@example.test", "x")).toEqual(RATE_LIMITED);
      expect(verifyPassword).not.toHaveBeenCalled();

      const signUp = await Promise.all(Array.from({ length: REGISTER_IP_LIMIT + 3 }, () => tryRegister(HOME)));
      expect(signUp.filter((r) => r.ok)).toHaveLength(REGISTER_IP_LIMIT);
      expect(signUp.filter((r) => !r.ok && r.error === "RATE_LIMITED")).toHaveLength(3);
      expect(hashPassword).toHaveBeenCalledTimes(REGISTER_IP_LIMIT);
    });
  });

  it("memory windows reset, and the number of tracked keys is bounded (expired first, then oldest)", () => {
    const limiter = createMemoryLimiter(3);
    expect([limiter.count("a", 1_000, 0), limiter.count("a", 1_000, 999)]).toEqual([1, 2]);
    expect(limiter.count("a", 1_000, 1_000)).toBe(1); // new window

    limiter.count("b", 100, 1_000);
    limiter.count("c", 5_000, 1_000);
    limiter.count("d", 5_000, 1_200); // full: "b" has expired and makes room
    expect(limiter.size).toBe(3);
    expect(limiter.count("a", 1_000, 1_200)).toBe(2);
    limiter.count("e", 5_000, 1_300); // full, none expired: the oldest ("a") goes
    expect(limiter.size).toBe(3);
    expect(limiter.count("c", 5_000, 1_300)).toBe(2);

    for (let i = 0; i < 100; i++) limiter.count(`k${i}`, 5_000, 1_400);
    expect(limiter.size).toBe(3);
  });
});

describe("rate-limit keys", () => {
  it("contain no raw IP or email", () => {
    const keys = [loginIpKey(HOME), loginFailureKey(HOME, "nour@example.test"), registerIpKey(HOME)].join(" ");
    expect(keys).not.toMatch(/203\.0|nour|example/);
  });

  it("IPv6 is grouped by /64; IPv4 and IPv4-mapped addresses stay separate", () => {
    expect(ipRateBucket("2001:db8:1:2::1")).toBe(ipRateBucket("2001:DB8:1:2:ffff:ffff:ffff:ffff"));
    expect(ipRateBucket("2001:db8:1:2::1")).not.toBe(ipRateBucket("2001:db8:1:3::1"));
    expect(ipRateBucket(HOME)).toBe(HOME);
    expect(ipRateBucket(`::ffff:${HOME}`)).not.toBe(ipRateBucket(`::ffff:${ELSEWHERE}`));
  });
});
