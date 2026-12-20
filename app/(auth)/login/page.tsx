import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { getCurrentUser } from "@/lib/auth";

async function LoginGate() {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");
  return <AuthForm mode="login" />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <LoginGate />
    </Suspense>
  );
}
