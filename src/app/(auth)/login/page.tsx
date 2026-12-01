import { Fuel } from "lucide-react";
import { LoginForm } from "@/features/auth/login-form";
import { getPublicConfig } from "@/lib/supabase/config";
export const dynamic = "force-dynamic";
export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const params = await searchParams;
  return <main className="flex min-h-dvh items-center justify-center px-5 py-12">
    <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-10" aria-labelledby="login-title">
      <Fuel aria-hidden="true" className="mb-6 size-10 text-teal-800" />
      <p className="mb-2 text-sm font-bold tracking-widest text-teal-800">FUELSHIFT</p>
      <h1 id="login-title" className="text-3xl font-semibold">Welcome back</h1>
      <p className="mb-8 mt-3 text-slate-600">Sign in to your station workspace.</p>
      <LoginForm enabled={!!getPublicConfig()} accessDenied={params.error === "access"} />
      <p className="mt-7 text-sm text-slate-500">Account access is managed by your station administrator.</p>
    </section>
  </main>;
}
