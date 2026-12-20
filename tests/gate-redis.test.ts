import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { checkIns, memberships } from "@/db/schema";
import { freezeMembership, renewMembership, unfreezeMembership } from "@/lib/actions/memberships";
import { getGateMembershipState } from "@/lib/data/memberships";
import { getRedis } from "@/lib/redis/client";
import {
  invalidateMembershipCache,
  readMembershipCache,
  writeMembershipCache,
} from "@/lib/redis/membership-cache";
import {
  GATE_STAFF_LIMIT,
  gateStaffKey,
  hitRateLimit,
  resetFailOpenWarningForTests,
} from "@/lib/redis/rate-limit";
import { as, gateTokenFor, makeMembership, makeUser, memberWithPlan, scan, signedInAs } from "./helpers";
import { withRedisDown } from "./support/redis";

const DAY = 24 * 3_600_000;

async function trainerJar() {
  return signedInAs(await makeUser("TRAINER", "gate"));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("membership cache", () => {
  it("a cache hit answers without reading Postgres", async () => {
    const member = await makeUser("MEMBER");
    const m = await makeMembership(member.id);

    expect(await getGateMembershipState(member.id)).toMatchObject({ state: "active" });
    expect((await readMembershipCache(member.id)).value).toMatchObject({ state: "active" });
    expect(await getRedis().pttl(`gym:membership:${member.id}`)).toBeGreaterThan(0);
    expect(await getRedis().pttl(`gym:membership:${member.id}`)).toBeLessThanOrEqual(60_000);

    // Remove the membership behind the cache's back (no invalidation). If the next read went to
    // Postgres it would say "none"; the cached "active" proves the DB was not read.
    await db.delete(memberships).where(eq(memberships.id, m.id));
    expect(await getGateMembershipState(member.id)).toMatchObject({ state: "active" });

    // Once invalidated, Postgres is the source of truth again.
    await invalidateMembershipCache(member.id);
    expect(await getGateMembershipState(member.id)).toEqual({ state: "none" });
  });

  it("a cached 'active' past the membership's end is not trusted", async () => {
    const member = await makeUser("MEMBER");
    await makeMembership(member.id, { startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + 5_000) });
    expect(await getGateMembershipState(member.id)).toMatchObject({ state: "active" });
    // Same cache entry, read "after" the end: falls through to Postgres, which says none.
    expect(await getGateMembershipState(member.id, new Date(Date.now() + 10_000))).toEqual({ state: "none" });
  });

  it("freeze -> the next scan is rejected immediately (no 60s wait); unfreeze -> accepted immediately", async () => {
    const admin = await signedInAs(await makeUser("ADMIN"));
    const member = await makeUser("MEMBER", "frida");
    const m = await makeMembership(member.id, { endsAt: new Date(Date.now() + 2 * DAY) });
    const gate = await trainerJar();

    // Warm the cache with "active".
    expect(await getGateMembershipState(member.id)).toMatchObject({ state: "active" });

    expect(await as(admin, () => freezeMembership({ membershipId: m.id }))).toMatchObject({ ok: true });
    expect((await scan(gate, { token: gateTokenFor(member.id) })).body).toEqual({ ok: false, error: "FROZEN" });

    expect(await as(admin, () => unfreezeMembership({ membershipId: m.id }))).toMatchObject({ ok: true });
    expect((await scan(gate, { token: gateTokenFor(member.id) })).body).toMatchObject({ ok: true });
  });

  it("renew of an expired membership -> the next scan is accepted immediately", async () => {
    const admin = await signedInAs(await makeUser("ADMIN"));
    const member = await makeUser("MEMBER");
    const m = await makeMembership(member.id, {
      status: "expired",
      startsAt: new Date(Date.now() - 40 * DAY),
      endsAt: new Date(Date.now() - DAY),
    });
    const gate = await trainerJar();

    expect((await scan(gate, { token: gateTokenFor(member.id) })).body).toEqual({
      ok: false,
      error: "NO_ACTIVE_MEMBERSHIP",
    });
    expect((await readMembershipCache(member.id)).value).toEqual({ state: "none" }); // cached negative

    const renewed = await as(admin, () =>
      renewMembership({ membershipId: m.id, endsAt: new Date(Date.now() + 30 * DAY).toISOString() }),
    );
    expect(renewed).toMatchObject({ ok: true, data: { status: "active" } });
    expect((await scan(gate, { token: gateTokenFor(member.id) })).body).toMatchObject({ ok: true });
  });

  it("a fill that raced with an invalidation does not write its stale state back", async () => {
    const member = await makeUser("MEMBER");
    // A scan misses the cache and reads the generation, then queries Postgres ("active")...
    const before = await readMembershipCache(member.id);
    expect(before.value).toBeNull();
    // ...meanwhile an admin freezes the membership and invalidates...
    await invalidateMembershipCache(member.id);
    // ...and only then does the slow scan try to cache what it read.
    await writeMembershipCache(member.id, { state: "active", endsAt: new Date(Date.now() + DAY) }, before.generation);
    expect((await readMembershipCache(member.id)).value).toBeNull();

    // With an unchanged generation the fill is written.
    const fresh = await readMembershipCache(member.id);
    await writeMembershipCache(member.id, { state: "frozen" }, fresh.generation);
    expect((await readMembershipCache(member.id)).value).toEqual({ state: "frozen" });
    // Every key carries a TTL.
    expect(await getRedis().pttl(`gym:membership-gen:${member.id}`)).toBeGreaterThan(0);
  });

  it("cancel invalidates too", async () => {
    const { user, jar } = await memberWithPlan();
    const [m] = await db.select().from(memberships).where(eq(memberships.userId, user.id));
    expect(await getGateMembershipState(user.id)).toMatchObject({ state: "active" });

    const { cancelMembership } = await import("@/lib/actions/memberships");
    expect(await as(jar, () => cancelMembership({ membershipId: m.id }))).toMatchObject({ ok: true });
    expect((await readMembershipCache(user.id)).value).toBeNull();
    expect((await scan(await trainerJar(), { token: gateTokenFor(user.id) })).body).toEqual({
      ok: false,
      error: "NO_ACTIVE_MEMBERSHIP",
    });
  });
});

describe("rate limiting", () => {
  it("counts atomically, rejects over the limit, and resets after the window", async () => {
    const key = "gym:ratelimit:test:window";
    const results = await Promise.all(Array.from({ length: 5 }, () => hitRateLimit(key, 3, 1_000)));
    expect(results.filter(Boolean)).toHaveLength(3); // exactly the limit, even when concurrent
    expect(await hitRateLimit(key, 3, 1_000)).toBe(false);
    const ttl = await getRedis().pttl(key);
    expect(ttl).toBeGreaterThan(0); // the key always carries a TTL
    expect(ttl).toBeLessThanOrEqual(1_000);

    await new Promise((r) => setTimeout(r, 1_100));
    expect(await hitRateLimit(key, 3, 1_000)).toBe(true);
  });

  it("the gate returns RATE_LIMITED (429) once a staff account exceeds GATE_STAFF_LIMIT", async () => {
    const trainer = await makeUser("TRAINER");
    const jar = await signedInAs(trainer);
    const { user } = await memberWithPlan();
    // Exhaust the window directly instead of sending 60 requests.
    await getRedis().set(gateStaffKey(trainer.id), String(GATE_STAFF_LIMIT), "PX", 60_000);

    const res = await scan(jar, { token: gateTokenFor(user.id) });
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ ok: false, error: "RATE_LIMITED" });
    expect(await db.select().from(checkIns)).toHaveLength(0);

    // Another staff account is not affected.
    const other = await signedInAs(await makeUser("ADMIN"));
    expect((await scan(other, { token: gateTokenFor(user.id) })).status).toBe(200);
  });

  it("per-IP limit applies only behind trusted proxies; a spoofed X-Forwarded-For is ignored", async () => {
    const { clientIpFrom } = await import("@/lib/gate/client-ip");
    const h = (xff: string) => new Headers({ "x-forwarded-for": xff });
    expect(clientIpFrom(h("1.2.3.4"), 0)).toBeNull(); // no trusted proxy: header ignored
    expect(clientIpFrom(h("6.6.6.6, 1.2.3.4"), 1)).toBe("1.2.3.4"); // rightmost = added by our proxy
    expect(clientIpFrom(h("6.6.6.6, 1.2.3.4, 10.0.0.1"), 2)).toBe("1.2.3.4");
    expect(clientIpFrom(h("1.2.3.4"), 2)).toBeNull(); // fewer entries than hops
    expect(clientIpFrom(h("not-an-ip"), 1)).toBeNull();
    expect(clientIpFrom(new Headers(), 1)).toBeNull();
  });
});

describe("Redis down: graceful degradation", () => {
  it("check-in still works via Postgres, fast, with no Redis error leaking", async () => {
    const { user } = await memberWithPlan("offline");
    const [plan] = await db.select().from(memberships).where(eq(memberships.userId, user.id));
    const jar = await trainerJar();
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await withRedisDown(async () => {
      const started = Date.now();
      const res = await scan(jar, { token: gateTokenFor(user.id) });
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, member: { name: "offline" }, membership: { endsAt: plan.endsAt.toISOString() } });
      expect(res.text).not.toMatch(/redis|ECONN|timed out|stream/i);
    });
    expect(await db.select().from(checkIns)).toHaveLength(1);
  });

  it("replaying an accepted token is still REPLAYED (Postgres UNIQUE nonce)", async () => {
    const { user } = await memberWithPlan();
    const jar = await trainerJar();
    const token = gateTokenFor(user.id);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await withRedisDown(async () => {
      expect((await scan(jar, { token })).body).toMatchObject({ ok: true });
      const replay = await scan(jar, { token });
      expect(replay.status).toBe(409);
      expect(replay.body).toEqual({ ok: false, error: "REPLAYED" });
      // Concurrent replays too.
      const results = await Promise.all(Array.from({ length: 3 }, () => scan(jar, { token })));
      expect(results.every((r) => r.body.error === "REPLAYED")).toBe(true);
    });
    expect(await db.select().from(checkIns)).toHaveLength(1);
  });

  it("cooldown and concurrency are still enforced by Postgres", async () => {
    const { user } = await memberWithPlan();
    const jar = await trainerJar();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await withRedisDown(async () => {
      const results = await Promise.all(Array.from({ length: 3 }, () => scan(jar, { token: gateTokenFor(user.id) })));
      expect(results.filter((r) => r.body.ok === true)).toHaveLength(1);
      expect(results.filter((r) => r.body.error === "COOLDOWN")).toHaveLength(2);
    });
    expect(await db.select().from(checkIns)).toHaveLength(1);
  });

  it("rate limiting fails open and warns once per interval", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    resetFailOpenWarningForTests();
    await withRedisDown(async () => {
      for (let i = 0; i < 5; i++) expect(await hitRateLimit("gym:ratelimit:test:down", 1, 60_000)).toBe(true);
    });
    const failOpenWarnings = warn.mock.calls.filter((args) => String(args[0]).startsWith("[rate-limit]"));
    expect(failOpenWarnings).toHaveLength(1);
    expect(failOpenWarnings[0].join(" ")).not.toMatch(/127\.0\.0\.1|redis:\/\//);
  });

  it("membership reads fall back to Postgres and writes still succeed", async () => {
    const admin = await signedInAs(await makeUser("ADMIN"));
    const member = await makeUser("MEMBER");
    const m = await makeMembership(member.id);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await withRedisDown(async () => {
      expect(await getGateMembershipState(member.id)).toMatchObject({ state: "active" });
      expect(await as(admin, () => freezeMembership({ membershipId: m.id }))).toMatchObject({ ok: true });
      expect(await getGateMembershipState(member.id)).toEqual({ state: "frozen" });
    });
  });
});
