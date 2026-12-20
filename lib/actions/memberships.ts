"use server";

import { ROLE, type Membership } from "@/db/schema";
import { ok, parseInput, runAction, type ActionResult } from "@/lib/action-result";
import { FREEZE_MANAGER_ROLES, requireRole, requireUser } from "@/lib/auth";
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

/** TRAINER or ADMIN (any member: owner decision). active -> frozen; the actor is audited. */
export async function freezeMembership(input: unknown): Promise<ActionResult<Membership>> {
  return runAction(async () => {
    const actor = await requireRole(...FREEZE_MANAGER_ROLES);
    const parsed = parseInput(memberships.membershipTransitionSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await memberships.freezeMembership(actor, parsed.data.membershipId));
  });
}

/** TRAINER or ADMIN. frozen -> active; ends_at moves out by the time spent frozen; the actor is audited. */
export async function unfreezeMembership(input: unknown): Promise<ActionResult<Membership>> {
  return runAction(async () => {
    const actor = await requireRole(...FREEZE_MANAGER_ROLES);
    const parsed = parseInput(memberships.membershipTransitionSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await memberships.unfreezeMembership(actor, parsed.data.membershipId));
  });
}

/** ADMIN only. active | expired -> active with a later ends_at. */
export async function renewMembership(input: unknown): Promise<ActionResult<Membership>> {
  return runAction(async () => {
    await requireRole(ROLE.ADMIN);
    const parsed = parseInput(memberships.renewMembershipSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await memberships.renewMembership({ membershipId: parsed.data.membershipId, endsAt: parsed.data.endsAt }));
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
