import "server-only";
import type { ProfileDisplayQueryClient } from "@/lib/rpc/shift-review";
import type { createClient } from "./server";

export function createProfileDisplayClient(
  supabase: Awaited<ReturnType<typeof createClient>>,
): ProfileDisplayQueryClient {
  return {
    async fetchProfilesByIds(ids) {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name, role, is_active")
        .in("id", [...ids]);
      return { data, error };
    },
  };
}
