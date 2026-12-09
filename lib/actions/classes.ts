"use server";

import { ROLE, type GymClass } from "@/db/schema";
import { fail, ok, parseInput, runAction, type ActionResult } from "@/lib/action-result";
import { hasRole, requireRole } from "@/lib/auth";
import * as classes from "@/lib/data/classes";
import { classIdSchema, createClassSchema } from "@/lib/validation";

export async function createClass(input: unknown): Promise<ActionResult<GymClass>> {
  return runAction(async () => {
    const viewer = await requireRole(ROLE.TRAINER, ROLE.ADMIN);
    const parsed = parseInput(createClassSchema, input);
    if (!parsed.ok) return parsed.result;

    const isAdmin = hasRole(viewer, ROLE.ADMIN);
    if (isAdmin && !parsed.data.trainerId) return fail("INVALID_INPUT", ["trainerId: required for admins"]);
    if (!isAdmin && parsed.data.trainerId) return fail("INVALID_INPUT", ["trainerId: not allowed"]);

    return ok(await classes.createClass(viewer, parsed.data));
  });
}

export async function deleteClass(input: unknown): Promise<ActionResult<null>> {
  return runAction(async () => {
    const viewer = await requireRole(ROLE.TRAINER, ROLE.ADMIN);
    const parsed = parseInput(classIdSchema, input);
    if (!parsed.ok) return parsed.result;

    await classes.deleteClass(viewer, parsed.data.classId);
    return ok(null);
  });
}

export async function listClassMembers(
  input: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof classes.listClassMembers>>>> {
  return runAction(async () => {
    const viewer = await requireRole(ROLE.TRAINER, ROLE.ADMIN);
    const parsed = parseInput(classIdSchema, input);
    if (!parsed.ok) return parsed.result;

    return ok(await classes.listClassMembers(viewer, parsed.data.classId));
  });
}
