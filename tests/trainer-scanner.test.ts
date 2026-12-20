import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { checkIns, memberships } from "@/db/schema";
import { freezeMembership, renewMembership, unfreezeMembership } from "@/lib/actions/memberships";
import { gateCooldownSeconds } from "@/lib/gate/config";
import { GATE_ERRORS, type GateError } from "@/lib/gate/result";
import { getRedis } from "@/lib/redis/client";
import { readMembershipCache } from "@/lib/redis/membership-cache";
import { GATE_STAFF_LIMIT, gateStaffKey } from "@/lib/redis/rate-limit";
import { as, gateTokenFor, makeMembership, makeUser, scan, signedInAs } from "./helpers";
import { withRedisDown } from "./support/redis";

const DAY = 24 * 3_600_000;
const NAME = "Nour Adel";

afterEach(() => {
  vi.restoreAllMocks();
});

async function nour(opts: Parameters<typeof makeMembership>[1] | null = {}) {
  const user = await makeUser("MEMBER", NAME);
  const plan = opts ? await makeMembership(user.id, { endsAt: new Date(Date.now() + 32 * DAY), ...opts }) : null;
  return { user, plan };
}

const reload = async (id: string) => (await db.select().from(memberships).where(eq(memberships.id, id)))[0];

/** Pushes the member's check-ins back past the cooldown so the next scan is allowed again. */
async function passCooldown(userId: string) {
  await db
    .update(checkIns)
    .set({ checkedInAt: new Date(Date.now() - (gateCooldownSeconds + 5) * 1000) })
    .where(eq(checkIns.userId, userId));
}

describe("gate scan success: member name and membership end date", () => {
  it("TRAINER and ADMIN both get 200 with member.name and membership.endsAt (and nothing else)", async () => {
    const { user, plan } = await nour();
    const trainer = await signedInAs(await makeUser("TRAINER", "coach.mona"));

    const res = await scan(trainer, { token: gateTokenFor(user.id) });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, member: { name: NAME }, membership: { endsAt: plan!.endsAt.toISOString() } });
    expect(res.text).not.toContain(user.id);
    expect(res.text).not.toContain(user.email);
    expect(res.text).not.toContain(plan!.id);

    const other = await nour();
    const admin = await signedInAs(await makeUser("ADMIN"));
    const adminRes = await scan(admin, { token: gateTokenFor(other.user.id) });
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toEqual({
      ok: true,
      member: { name: NAME },
      membership: { endsAt: other.plan!.endsAt.toISOString() },
    });
  });

  it("the cache-hit path and the Postgres path (cold cache, Redis down) return the same endsAt", async () => {
    const { user, plan } = await nour();
    const jar = await signedInAs(await makeUser("TRAINER"));
    const expected = plan!.endsAt.toISOString();

    // 1. Cold cache: answered from Postgres, which then fills the cache.
    expect((await readMembershipCache(user.id)).value).toBeNull();
    const fromDb = await scan(jar, { token: gateTokenFor(user.id) });
    expect(fromDb.body).toMatchObject({ ok: true, membership: { endsAt: expected } });

    // 2. Cache now holds the same end date; the next scan is a cache hit.
    const cached = (await readMembershipCache(user.id)).value;
    expect(cached).toEqual({ state: "active", endsAt: plan!.endsAt });
    await passCooldown(user.id);
    const fromCache = await scan(jar, { token: gateTokenFor(user.id) });
    expect(fromCache.body).toMatchObject({ ok: true, membership: { endsAt: expected } });

    // 3. Redis down: Postgres only.
    await passCooldown(user.id);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await withRedisDown(async () => {
      const offline = await scan(jar, { token: gateTokenFor(user.id) });
      expect(offline.body).toMatchObject({ ok: true, membership: { endsAt: expected } });
    });
  });
});

describe("gate scan errors carry no member data", () => {
  it("every gate error code is the bare { ok: false, error } with no name and no date", async () => {
    const jar = await signedInAs(await makeUser("TRAINER"));
    const seen = new Map<GateError, string>();
    const secret: string[] = [NAME];

    async function expectBare(token: string, error: GateError, j = jar) {
      const res = await scan(j, { token });
      expect(res.body).toEqual({ ok: false, error });
      for (const s of secret) expect(res.text).not.toContain(s);
      expect(res.text).not.toMatch(/endsAt|membership|member|name|\d{4}-\d{2}-\d{2}/);
      seen.set(error, res.text);
    }

    const active = await nour();
    secret.push(active.plan!.endsAt.toISOString(), active.user.id);

    await expectBare("not-a-token", "INVALID_TOKEN");
    await expectBare(gateTokenFor(active.user.id, new Date(Date.now() - 120_000)), "EXPIRED");

    const token = gateTokenFor(active.user.id);
    expect((await scan(jar, { token })).body).toMatchObject({ ok: true }); // a real check-in
    await expectBare(token, "REPLAYED");
    await expectBare(gateTokenFor(active.user.id), "COOLDOWN");

    const frozen = await nour({ status: "frozen" });
    secret.push(frozen.plan!.endsAt.toISOString(), frozen.user.id);
    await expectBare(gateTokenFor(frozen.user.id), "FROZEN");

    const none = await nour(null);
    secret.push(none.user.id);
    await expectBare(gateTokenFor(none.user.id), "NO_ACTIVE_MEMBERSHIP");

    const limited = await makeUser("TRAINER");
    await getRedis().set(gateStaffKey(limited.id), String(GATE_STAFF_LIMIT), "PX", 60_000);
    const fresh = await nour();
    secret.push(fresh.plan!.endsAt.toISOString());
    await expectBare(gateTokenFor(fresh.user.id), "RATE_LIMITED", await signedInAs(limited));

    expect([...seen.keys()].sort()).toEqual([...GATE_ERRORS].sort()); // every code covered
  });
});

describe("trainer stays read-only", () => {
  it("freeze -> the next scan is FROZEN immediately, with no name or date (invalidation works on the new shape)", async () => {
    const { user, plan } = await nour();
    const trainer = await signedInAs(await makeUser("TRAINER"));
    const admin = await signedInAs(await makeUser("ADMIN"));

    // Warm the cache through a real scan.
    expect((await scan(trainer, { token: gateTokenFor(user.id) })).body).toMatchObject({
      ok: true,
      membership: { endsAt: plan!.endsAt.toISOString() },
    });
    expect((await readMembershipCache(user.id)).value).toMatchObject({ state: "active" });

    expect(await as(admin, () => freezeMembership({ membershipId: plan!.id }))).toMatchObject({ ok: true });
    await passCooldown(user.id);
    const res = await scan(trainer, { token: gateTokenFor(user.id) });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ ok: false, error: "FROZEN" });
    expect(res.text).not.toContain(NAME);
  });

  it("TRAINER calling freeze / unfreeze / renew on a member's plan -> FORBIDDEN; DB and gate view unchanged", async () => {
    const { user, plan } = await nour();
    const frozenPlan = (await nour({ status: "frozen" })).plan!;
    const trainer = await signedInAs(await makeUser("TRAINER"));
    const later = new Date(Date.now() + 120 * DAY).toISOString();

    // Warm the cache so a wrongly-run action would also have to invalidate it to show.
    expect((await scan(trainer, { token: gateTokenFor(user.id) })).body).toMatchObject({ ok: true });

    expect(await as(trainer, () => freezeMembership({ membershipId: plan!.id }))).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(await as(trainer, () => unfreezeMembership({ membershipId: frozenPlan.id }))).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await as(trainer, () => renewMembership({ membershipId: plan!.id, endsAt: later }))).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });

    expect(await reload(plan!.id)).toEqual(plan);
    expect(await reload(frozenPlan.id)).toEqual(frozenPlan);

    await passCooldown(user.id);
    expect((await scan(trainer, { token: gateTokenFor(user.id) })).body).toEqual({
      ok: true,
      member: { name: NAME },
      membership: { endsAt: plan!.endsAt.toISOString() },
    });
  });
});
