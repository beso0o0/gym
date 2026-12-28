import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";

async function LoginGate() {
  const user = await getCurrentUser();
  if (user) redirect("/dashboard");
  // Reading the session cookie above makes this render per request, so these are runtime values.
  const demos = [];
  if (env.DEMO_LOGIN_EMAIL && env.DEMO_LOGIN_PASSWORD) {
    demos.push({ label: "Member", email: env.DEMO_LOGIN_EMAIL, password: env.DEMO_LOGIN_PASSWORD });
  }
  if (env.DEMO_ADMIN_EMAIL && env.DEMO_ADMIN_PASSWORD) {
    demos.push({ label: "Admin", email: env.DEMO_ADMIN_EMAIL, password: env.DEMO_ADMIN_PASSWORD });
  }
  return <AuthForm mode="login" demos={demos} />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-volt-bg" />}>
      <LoginGate />
    </Suspense>
  );
}
