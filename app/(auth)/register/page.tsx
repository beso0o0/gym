import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { getCurrentUser } from "@/lib/auth";

async function RegisterGate() {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");
  return <AuthForm mode="register" />;
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <RegisterGate />
    </Suspense>
  );
}
