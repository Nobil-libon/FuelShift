import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getPublicConfig } from "@/lib/supabase/config";
import { parseProfile, type Role } from "./profile";

// React cache deduplicates within a server render only; no shared profile cache.
export const requireProfile = cache(async () => {
  if (!getPublicConfig()) redirect("/login");
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login");
  const { data, error: profileError } = await supabase.rpc("get_my_profile");
  const profile = profileError ? null : parseProfile(data, user.id);
  if (!profile) redirect("/login?error=access");
  return profile;
});

export async function requireRole(role: Role) {
  const profile = await requireProfile();
  if (profile.role !== role) redirect("/login?error=access");
  return profile;
}
