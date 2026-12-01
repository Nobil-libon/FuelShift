import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getPublicConfig } from "@/lib/supabase/config";
import { parseProfile, roleHome } from "@/lib/auth/profile";
import { signOut } from "@/features/auth/actions";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function UnauthorizedPage() {
  let homeHref = "/login";
  let signedInName: string | null = null;

  if (getPublicConfig()) {
    try {
      const supabase = await createClient();
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (!error && user) {
        const { data, error: profileError } = await supabase.rpc("get_my_profile");
        const profile = profileError ? null : parseProfile(data, user.id);
        if (profile) {
          homeHref = roleHome(profile.role);
          signedInName = profile.full_name;
        }
      }
    } catch {
      homeHref = "/login";
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-12">
      <section
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-10"
        aria-labelledby="unauthorized-title"
      >
        <ShieldAlert aria-hidden="true" className="mb-5 size-10 text-amber-700" />
        <p className="text-xs font-bold uppercase tracking-widest text-amber-800">
          Access Restricted
        </p>
        <h1 id="unauthorized-title" className="mt-2 text-2xl font-semibold text-slate-900">
          You do not have permission to open this workspace
        </h1>
        <p className="mt-3 text-sm text-slate-600">
          {signedInName
            ? `Signed in as ${signedInName}. Return to your assigned FuelShift workspace or sign out.`
            : "Sign in with an authorized active FuelShift account to continue."}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild>
            <Link href={homeHref}>
              {signedInName ? "Go to my workspace" : "Go to sign in"}
            </Link>
          </Button>
          {signedInName && (
            <form action={signOut}>
              <Button type="submit" variant="outline">
                Sign out
              </Button>
            </form>
          )}
        </div>
      </section>
    </main>
  );
}
