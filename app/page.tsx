import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

async function RootRedirect() {
  const user = await getCurrentUser();
  return redirect(user ? "/dashboard" : "/login");
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <RootRedirect />
    </Suspense>
  );
}
