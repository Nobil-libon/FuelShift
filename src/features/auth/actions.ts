"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getPublicConfig } from "@/lib/supabase/config";
import { parseProfile, roleHome } from "@/lib/auth/profile";

const credentialsSchema = z.object({ email: z.email().max(254), password: z.string().min(1).max(1024) });
export type LoginState = { error: string | null };
export async function signIn(_state: LoginState, form: FormData): Promise<LoginState> {
  const credentials = credentialsSchema.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!credentials.success) return { error: "Enter a valid email address and password." };
  if (!getPublicConfig()) return { error: "Sign-in is not available yet." };
  let destination: string;
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword(credentials.data);
    if (error) return { error: "Unable to sign in. Check your credentials and access." };
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    const { data, error: profileError } = await supabase.rpc("get_my_profile");
    const profile = user && !userError && !profileError ? parseProfile(data, user.id) : null;
    if (!profile) {
      await supabase.auth.signOut({ scope: "local" });
      return { error: "Unable to sign in. Check your credentials and access." };
    }
    destination = roleHome(profile.role);
  } catch {
    return { error: "Sign-in is temporarily unavailable. Please try again." };
  }
  redirect(destination);
}
export async function signOut() {
  if (getPublicConfig()) {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) throw new Error("Unable to sign out. Please try again.");
  }
  redirect("/login");
}
