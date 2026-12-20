import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { checkIns, memberships } from "@/db/schema";
import { gateCooldownSeconds } from "@/lib/gate/config";
import { anonymous, gateTokenFor, makeMembership, makeUser, memberWithPlan, scan, signedInAs } from "./helpers";

const DAY = 24 * 3_600_000;

async function staffJar(role: "TRAINER" | "ADMIN" = "TRAINER") {
  const staff = await makeUser(role, `staff-${role.toLowerCase()}`);
  return { staff, jar: await signedInAs(staff) };
}

describe("POST /api/gate/check-in: authorization", () => {
  it("anonymous -> 401, MEMBER -> 403 (even with their own valid token); nothing recorded", async () => {
    const { user, jar: memberJar } = await memberWithPlan();
    const token = gateTokenFor(user.id);

    const anon = await scan(anonymous(), { token });
    expect(anon.status).toBe(401);
    expect(anon.body).toEqual({ ok: false, error: "UNAUTHENTICATED" });

    const asMember = await scan(memberJar, { token });
    expect(asMember.status).toBe(403);
    expect(asMember.body).toEqual({ ok: false, error: "FORBIDDEN" });

    expect(await db.select().from(checkIns)).toHaveLength(0);
  });

  it("a MEMBER cannot check in another member with that member's token", async () => {
    const { user: victim } = await memberWithPlan("victim");
    const { jar: attackerJar } = await memberWithPlan("attacker");
    const res = await scan(attackerJar, { token: gateTokenFor(victim.id) });
    expect(res.status).toBe(403);
    expect(await db.select().from(checkIns)).toHaveLength(0);
  });

  it("TRAINER and ADMIN may scan; the member comes from the token, scanned_by from the session", async () => {
    const { user } = await memberWithPlan("nour");
    const { staff, jar } = await staffJar("TRAINER");

    const res = await scan(jar, { token: gateTokenFor(user.id) });
    expect(res.status).toBe(200);
    const [plan] = await db.select().from(memberships).where(eq(memberships.userId, user.id));
    expect(res.body).toEqual({ ok: true, member: { name: "nour" }, membership: { endsAt: plan.endsAt.toISOString() } });
    expect(res.text).not.toContain(user.id); // no ids or emails in the response
    expect(res.text).not.toContain(user.email);

    const rows = await db.select().from(checkIns);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: user.id, scannedBy: staff.id });

    const { user: other } = await memberWithPlan("other");
    const { jar: adminJar } = await staffJar("ADMIN");
    expect((await scan(adminJar, { token: gateTokenFor(other.id) })).status).toBe(200);
  });

  it("sets Cache-Control: no-store", async () => {
    const { jar } = await staffJar();
    const request = new Request("http://localhost/api/gate/check-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "x" }),
    });
    const { POST } = await import("@/app/api/gate/check-in/route");
    const { as } = await import("./helpers");
    const res = await as(jar, () => POST(request));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("POST /api/gate/check-in: token and membership outcomes", () => {
  it("tampered, wrong-secret and expired tokens are rejected", async () => {
    const { user } = await memberWithPlan();
    const { jar } = await staffJar();
    const token = gateTokenFor(user.id);

    const tampered = token.slice(0, -2) + (token.at(-2) === "A" ? "B" : "A") + token.at(-1);
    expect((await scan(jar, { token: tampered })).body).toEqual({ ok: false, error: "INVALID_TOKEN" });

    const { signGateToken } = await import("@/lib/gate/token");
    const wrongKey = signGateToken(user.id, "an-attacker-chosen-secret-0123456789abcdef").token;
    expect((await scan(jar, { token: wrongKey })).body).toEqual({ ok: false, error: "INVALID_TOKEN" });

    const expired = gateTokenFor(user.id, new Date(Date.now() - 120_000));
    const res = await scan(jar, { token: expired });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ ok: false, error: "EXPIRED" });

    expect(await db.select().from(checkIns)).toHaveLength(0);
  });

  it("replaying an accepted token -> REPLAYED", async () => {
    const { user } = await memberWithPlan();
    const { jar } = await staffJar();
    const token = gateTokenFor(user.id);

    expect((await scan(jar, { token })).body).toMatchObject({ ok: true });
    const replay = await scan(jar, { token });
    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({ ok: false, error: "REPLAYED" });
    expect(await db.select().from(checkIns)).toHaveLength(1);
  });

  it("no membership, expired-by-date, expired status, cancelled, not started -> NO_ACTIVE_MEMBERSHIP", async () => {
    const { jar } = await staffJar();
    const cases: Array<Parameters<typeof makeMembership>[1] | null> = [
      null,
      { startsAt: new Date(Date.now() - 40 * DAY), endsAt: new Date(Date.now() - DAY) },
      { status: "expired" },
      { status: "cancelled" },
      { startsAt: new Date(Date.now() + DAY) },
    ];
    for (const opts of cases) {
      const member = await makeUser("MEMBER");
      if (opts) await makeMembership(member.id, opts);
      const res = await scan(jar, { token: gateTokenFor(member.id) });
      expect(res.status).toBe(422);
      expect(res.body).toEqual({ ok: false, error: "NO_ACTIVE_MEMBERSHIP" });
    }
    expect(await db.select().from(checkIns)).toHaveLength(0);
  });

  it("a frozen membership -> FROZEN", async () => {
    const member = await makeUser("MEMBER");
    await makeMembership(member.id, { status: "frozen" });
    const { jar } = await staffJar();
    const res = await scan(jar, { token: gateTokenFor(member.id) });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ ok: false, error: "FROZEN" });
  });

  it("a token for a staff user (not a MEMBER) is never accepted", async () => {
    const trainer = await makeUser("TRAINER", "coach");
    await makeMembership(trainer.id); // even with a (bogus) membership row
    const { jar } = await staffJar("ADMIN");
    expect((await scan(jar, { token: gateTokenFor(trainer.id) })).body).toEqual({
      ok: false,
      error: "NO_ACTIVE_MEMBERSHIP",
    });
  });
});

describe("POST /api/gate/check-in: cooldown and concurrency", () => {
  it("a second check-in within the cooldown -> COOLDOWN; allowed again once it has passed", async () => {
    expect(gateCooldownSeconds).toBeGreaterThan(0);
    const { user } = await memberWithPlan();
    const { jar } = await staffJar();

    expect((await scan(jar, { token: gateTokenFor(user.id) })).body).toMatchObject({ ok: true });
    const second = await scan(jar, { token: gateTokenFor(user.id) });
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ ok: false, error: "COOLDOWN" });

    // Move the first check-in back past the cooldown window.
    await db
      .update(checkIns)
      .set({ checkedInAt: new Date(Date.now() - (gateCooldownSeconds + 5) * 1000) })
      .where(eq(checkIns.userId, user.id));
    expect((await scan(jar, { token: gateTokenFor(user.id) })).body).toMatchObject({ ok: true });
    expect(await db.select().from(checkIns)).toHaveLength(2);
  });

  it("two simultaneous scans of the same member (different tokens) -> exactly one check-in", async () => {
    const { user } = await memberWithPlan();
    const a = await staffJar("TRAINER");
    const b = await staffJar("ADMIN");

    const results = await Promise.all([
      scan(a.jar, { token: gateTokenFor(user.id) }),
      scan(b.jar, { token: gateTokenFor(user.id) }),
      scan(a.jar, { token: gateTokenFor(user.id) }),
      scan(b.jar, { token: gateTokenFor(user.id) }),
    ]);
    expect(results.filter((r) => r.body.ok === true)).toHaveLength(1);
    expect(results.filter((r) => r.body.error === "COOLDOWN")).toHaveLength(3);
    expect(await db.select().from(checkIns)).toHaveLength(1);
  });

  it("the same token scanned simultaneously -> one ok, the rest REPLAYED", async () => {
    const { user } = await memberWithPlan();
    const { jar } = await staffJar();
    const token = gateTokenFor(user.id);

    const results = await Promise.all(Array.from({ length: 4 }, () => scan(jar, { token })));
    expect(results.filter((r) => r.body.ok === true)).toHaveLength(1);
    expect(results.filter((r) => r.body.error === "REPLAYED")).toHaveLength(3);
    expect(await db.select().from(checkIns)).toHaveLength(1);
  });
});

describe("POST /api/gate/check-in: malicious input", () => {
  it("rejects bad bodies with 400 and never echoes input", async () => {
    const { user } = await memberWithPlan();
    const { jar } = await staffJar();
    const token = gateTokenFor(user.id);
    const probe = "<script>alert('x')</script>";

    const cases: Array<{ body?: unknown; rawBody?: string; headers?: Record<string, string> }> = [
      { rawBody: "not json" },
      { rawBody: "" },
      { body: null },
      { body: [] },
      { body: {} },
      { body: { token: 123 } },
      { body: { token: "" } },
      { body: { token: probe } },
      { body: { token: "A".repeat(10_000) } },
      { body: { token, userId: user.id } }, // extra keys: no mass assignment of userId
      { body: { token, scannedBy: user.id } },
      { body: { token }, headers: { "content-type": "text/plain" } },
    ];
    for (const c of cases) {
      const res = await scan(jar, c.body, { rawBody: c.rawBody, headers: c.headers });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ ok: false, error: "INVALID_TOKEN" });
      expect(res.text).not.toContain("script");
    }
    expect(await db.select().from(checkIns)).toHaveLength(0);
  });

  it("rejects a cross-origin request even from a staff session", async () => {
    const { user } = await memberWithPlan();
    const { jar } = await staffJar();
    const res = await scan(jar, { token: gateTokenFor(user.id) }, { headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await db.select().from(checkIns)).toHaveLength(0);
  });
});
