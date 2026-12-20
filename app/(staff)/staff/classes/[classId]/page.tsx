import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { TrainerClassCard } from "@/components/trainer/TrainerClassCard";
import { STAFF_ROLES } from "@/lib/auth";
import { DomainError } from "@/lib/data/errors";
import { getTrainerClass, type TrainerClassItem } from "@/lib/data/trainer";
import { getPortalGate } from "@/lib/ui/portal";

const paramsSchema = z.strictObject({ classId: z.uuid() });

async function TrainerClassContent({ params }: { params: Promise<{ classId: string }> }) {
  const gate = await getPortalGate(...STAFF_ROLES);
  if (gate.status !== "ok") return null;

  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) notFound();

  // Another coach's class and an unknown id look the same: 404 (ADMIN included: own classes only).
  let cls: TrainerClassItem | null = null;
  try {
    cls = await getTrainerClass(gate.viewer, parsed.data.classId);
  } catch (error) {
    if (!(error instanceof DomainError && error.code === "NOT_FOUND")) throw error;
  }
  if (!cls) notFound(); // outside try/catch so the NEXT_HTTP_ERROR is never swallowed

  return (
    <div className="flex flex-col gap-6">
      <Link href="/staff" className="inline-flex min-h-11 items-center text-sm font-semibold text-volt-lime hover:underline">
        ← All my classes
      </Link>
      <TrainerClassCard cls={cls} linkToDetail={false} />
    </div>
  );
}

export default function TrainerClassPage({ params }: PageProps<"/staff/classes/[classId]">) {
  return (
    <Suspense fallback={<div className="h-48 animate-pulse rounded-2xl bg-volt-surface" />}>
      <TrainerClassContent params={params} />
    </Suspense>
  );
}
