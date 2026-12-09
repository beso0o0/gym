import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { sessions, users } from "@/db/schema";
import { login, logout, register } from "@/lib/actions/auth";
import { getCurrentUser } from "@/lib/auth";
import { hashSessionToken, SESSION_COOKIE } from "@/lib/auth/session";
import { anonymous, as, makeUser, PASSWORD, signedInAs } from "./helpers";

const DAY = 86_400_000;

describe("register", () => {
  it("creates a MEMBER, stores only the token hash, and sets a hardened cookie", async () => {
    const jar = anonymous();
    const res = await as(jar, () => register({ email: "  New@Example.TEST ", password: PASSWORD, name: "New" }));

    expect(res).toMatchObject({ ok: true, data: { email: "new@example.test", role: "MEMBER" } });
    const token = jar.get(SESSION_COOKIE)!.value;
    const [row] = await db.select().from(sessions);
    expect(row.tokenHash).toBe(hashSessionToken(token));
    expect(row.tokenHash).not.toBe(token);

    const { options } = jar.lastSet.get(SESSION_COOKIE)!;
    expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", secure: false });
    const ttl = options.expires!.getTime() - Date.now();
    expect(ttl).toBeGreaterThan(29 * DAY);
    expect(ttl).toBeLessThanOrEqual(30 * DAY);
  });

  it("rejects a mass-assigned role and writes nothing", async () => {
    const res = await as(anonymous(), () =>
      register({ email: "x@example.test", password: PASSWORD, name: "X", role: "ADMIN" }),
    );
    expect(res).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it("rejects a duplicate email regardless of case", async () => {
    await as(anonymous(), () => register({ email: "dup@example.test", password: PASSWORD, name: "A" }));
    const res = await as(anonymous(), () => register({ email: "DUP@example.test", password: PASSWORD, name: "B" }));
    expect(res).toEqual({ ok: false, error: "EMAIL_TAKEN" });
  });

  it.each([
    ["malformed email", { email: "not-an-email", password: PASSWORD, name: "A" }],
    ["short password", { email: "a@example.test", password: "short", name: "A" }],
    ["oversized password", { email: "a@example.test", password: "x".repeat(10_000), name: "A" }],
    ["wrong types", { email: ["a@example.test"], password: { $ne: "" }, name: 1 }],
    ["not an object", "DROP TABLE users;"],
  ])("rejects %s", async (_label, input) => {
    const res = await as(anonymous(), () => register(input));
    expect(res).toMatchObject({ ok: false, error: "INVALID_INPUT" });
    expect(await db.select().from(users)).toHaveLength(0);
  });
});

describe("login", () => {
  it("signs in with the right password", async () => {
    const user = await makeUser("MEMBER");
    const jar = anonymous();
    const res = await as(jar, () => login({ email: user.email, password: PASSWORD }));

    expect(res).toMatchObject({ ok: true, data: { id: user.id } });
    expect(res.ok && "passwordHash" in res.data).toBe(false);
    expect(await as(jar, getCurrentUser)).toMatchObject({ id: user.id });
  });

  it("returns the same error for a wrong password and an unknown email, and sets no cookie", async () => {
    const user = await makeUser("MEMBER");
    const wrongJar = anonymous();
    const unknownJar = anonymous();

    const wrong = await as(wrongJar, () => login({ email: user.email, password: "wrong-password" }));
    const unknown = await as(unknownJar, () => login({ email: "nobody@example.test", password: PASSWORD }));

    expect(wrong).toEqual({ ok: false, error: "INVALID_CREDENTIALS" });
    expect(unknown).toEqual(wrong);
    expect(wrongJar.has(SESSION_COOKIE)).toBe(false);
    expect(unknownJar.has(SESSION_COOKIE)).toBe(false);
    expect(await db.select().from(sessions)).toHaveLength(0);
  });

  it("rotates the session: the pre-login token stops working", async () => {
    const user = await makeUser("MEMBER");
    const jar = await signedInAs(user);
    const before = jar.get(SESSION_COOKIE)!.value;

    await as(jar, () => login({ email: user.email, password: PASSWORD }));

    expect(jar.get(SESSION_COOKIE)!.value).not.toBe(before);
    const rows = await db.select().from(sessions).where(eq(sessions.tokenHash, hashSessionToken(before)));
    expect(rows).toHaveLength(0);
  });
});

describe("session", () => {
  it("logout deletes the session row and clears the cookie", async () => {
    const user = await makeUser("MEMBER");
    const jar = await signedInAs(user);
    const token = jar.get(SESSION_COOKIE)!.value;

    expect(await as(jar, logout)).toEqual({ ok: true, data: null });

    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(jar.lastSet.get(SESSION_COOKIE)!.options.maxAge).toBe(0);
    expect(await db.select().from(sessions)).toHaveLength(0);

    // Replaying the old token after logout does not authenticate.
    const replay = anonymous();
    replay.set(SESSION_COOKIE, token);
    expect(await as(replay, getCurrentUser)).toBeNull();
  });

  it("rejects and deletes an expired session", async () => {
    const user = await makeUser("MEMBER");
    const jar = await signedInAs(user);
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.userId, user.id));

    expect(await as(jar, getCurrentUser)).toBeNull();
    expect(await db.select().from(sessions)).toHaveLength(0);
  });

  it.each([
    ["garbage", "not-a-token"],
    ["SQL in cookie", "' OR 1=1 --"],
    ["valid shape, unknown token", "A".repeat(43)],
  ])("treats a %s cookie as signed out", async (_label, value) => {
    await makeUser("MEMBER");
    const jar = anonymous();
    jar.set(SESSION_COOKIE, value);
    expect(await as(jar, getCurrentUser)).toBeNull();
  });

  it("does not accept the stored hash as a token", async () => {
    const user = await makeUser("MEMBER");
    await signedInAs(user);
    const [row] = await db.select().from(sessions);
    const jar = anonymous();
    jar.set(SESSION_COOKIE, row.tokenHash);
    expect(await as(jar, getCurrentUser)).toBeNull();
  });
});
