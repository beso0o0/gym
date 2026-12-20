import { Suspense } from "react";
import { redirect } from "next/navigation";
import { resolveHomePath } from "@/lib/ui/portal";

/** Sends each user to their own portal (MEMBER /dashboard, TRAINER /trainer, ADMIN /admin). */
async function RootRedirect() {
  return redirect(await resolveHomePath());
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <RootRedirect />
    </Suspense>
  );
}
