import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";

async function LoginGate() {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");
  // Reading the session cookie above makes this render per request, so these are runtime values.
  const { DEMO_LOGIN_EMAIL: email, DEMO_LOGIN_PASSWORD: password } = env;
  return <AuthForm mode="login" demo={email && password ? { email, password } : undefined} />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <LoginGate />
    </Suspense>
  );
}
