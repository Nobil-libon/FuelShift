import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadManagerShiftReviewDetail } from "@/lib/rpc/shift-review";
import { createProfileDisplayClient } from "@/lib/supabase/profile-query";
import { ManagerReviewDetailPanel } from "@/features/shifts/components/manager-review-detail";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";

export const dynamic = "force-dynamic";

export default async function ManagerReviewDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole("MANAGER");
  const { id } = await params;
  const supabase = await createClient();

  const res = await loadManagerShiftReviewDetail(
    supabase,
    createProfileDisplayClient(supabase),
    id,
    { limit: 20 },
  );

  return (
    <div className="space-y-6">
      <div>
        <Link href="/manager/reviews" className="text-sm font-semibold text-teal-800 hover:underline">
          ← Back to review queue
        </Link>
        <h1 className="mt-2 text-2xl font-semibold text-slate-900">Shift Review & Audit</h1>
      </div>
      {res.ok ? (
        <ManagerReviewDetailPanel initialReview={res.data} />
      ) : (
        <RpcErrorBanner code={res.code} message={res.message} />
      )}
    </div>
  );
}
