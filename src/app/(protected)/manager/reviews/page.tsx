import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadManagerPendingReviews } from "@/lib/rpc/shift-review";
import { createProfileDisplayClient } from "@/lib/supabase/profile-query";
import { PendingReviewsQueue } from "@/features/shifts/components/pending-reviews-queue";

export const dynamic = "force-dynamic";

export default async function ManagerReviewsQueuePage() {
  await requireRole("MANAGER");
  const supabase = await createClient();

  const res = await loadManagerPendingReviews(
    supabase,
    createProfileDisplayClient(supabase),
    { limit: 20 },
  );

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Manager</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">Pending Review Queue</h1>
      </header>
      <PendingReviewsQueue
        initialItems={res.ok ? res.data.items : []}
        initialNextCursor={res.ok ? res.data.next_cursor : null}
        initialError={res.ok ? null : { code: res.code, message: res.message }}
      />
    </div>
  );
}
