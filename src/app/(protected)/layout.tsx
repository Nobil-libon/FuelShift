import { requireProfile } from "@/lib/auth/session";
import { signOut } from "@/features/auth/actions";
import { Button } from "@/components/ui/button";
export const dynamic = "force-dynamic";
export default async function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireProfile();
  return <><header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 p-5"><span className="font-bold tracking-widest text-teal-800">FUELSHIFT</span><div className="flex items-center gap-4"><span className="text-sm">{profile.full_name}</span><form action={signOut}><Button variant="outline">Sign out</Button></form></div></div></header><main className="mx-auto max-w-5xl p-5 sm:p-8">{children}</main></>;
}
