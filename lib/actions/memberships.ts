"use server";

import { ROLE, type Membership } from "@/db/schema";
import { ok, parseInput, runAction, type ActionResult } from "@/lib/action-result";
import { requireRole, requireUser } from "@/lib/auth";
import * as memberships from "@/lib/data/memberships";
import { createMembershipSchema, membershipIdSchema } from "@/lib/validation";

export async function createMembership(input: unknown): Promise<ActionResult<Membership>> {
  return runAction(async () => {
    await requireRole(ROLE.ADMIN);
    const parsed = parseInput(createMembershipSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await memberships.createMembership(parsed.data));
  });
}

/** MEMBER: own. TRAINER: members booked into own classes. ADMIN: all. Out of scope -> NOT_FOUND. */
export async function getMembership(input: unknown): Promise<ActionResult<Membership>> {
  return runAction(async () => {
    const viewer = await requireUser();
    const parsed = parseInput(membershipIdSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await memberships.getMembership(viewer, parsed.data.membershipId));
  });
}

export async function listMemberships(): Promise<ActionResult<Membership[]>> {
  return runAction(async () => {
    const viewer = await requireUser();
    return ok(await memberships.listMemberships(viewer));
  });
}

export async function cancelMembership(input: unknown): Promise<ActionResult<Membership>> {
  return runAction(async () => {
    const viewer = await requireRole(ROLE.MEMBER, ROLE.ADMIN);
    const parsed = parseInput(membershipIdSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await memberships.cancelMembership(viewer, parsed.data.membershipId));
  });
}
