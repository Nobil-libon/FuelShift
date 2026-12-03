import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { callGetShiftAudit, callGetShiftDetail } from "@/lib/rpc/shift-review";
import { AuditTimeline } from "@/components/shifts/audit-timeline";
import { ExportShiftPdfButton } from "@/components/shifts/export-shift-pdf-button";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { ShiftFinancialSummary } from "@/components/shifts/shift-financial-summary";
import { ShiftStatusBadge } from "@/components/shifts/status-badge";
import { formatUtcTimestamp } from "@/lib/shifts/presentation";

export const dynamic = "force-dynamic";

export default async function AttendantShiftDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole("ATTENDANT");
  const { id } = await params;
  const supabase = await createClient();

  // Both reads independently enforce shift ownership in the database.
  const [detailRes, auditRes] = await Promise.all([
    callGetShiftDetail(supabase, id),
    callGetShiftAudit(supabase, { shiftId: id, limit: 20 }),
  ]);
  if (!detailRes.ok) {
    return (
      <div className="space-y-4">
        <Link href="/attendant/history" className="text-sm font-semibold text-teal-800 hover:underline">
          ← Back to shift history
        </Link>
        <RpcErrorBanner code={detailRes.code} message={detailRes.message} />
      </div>
    );
  }

  const { shift, readings, collections } = detailRes.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/attendant/history" className="text-sm font-semibold text-teal-800 hover:underline">
            ← Back to shift history
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold text-slate-900">Shift #{shift.shift_number}</h1>
            <ShiftStatusBadge status={shift.status} />
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Opened {formatUtcTimestamp(shift.opened_at)}
            {shift.submitted_at ? ` · Submitted ${formatUtcTimestamp(shift.submitted_at)}` : ""}
            {shift.reviewed_at ? ` · Reviewed ${formatUtcTimestamp(shift.reviewed_at)}` : ""}
          </p>
        </div>
        <ExportShiftPdfButton shiftId={shift.id} shiftNumber={shift.shift_number} />
      </div>

      {shift.review_remark && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <span className="font-semibold text-slate-900">Review remark: </span>
          <span className="text-slate-700">{shift.review_remark}</span>
        </div>
      )}

      <ShiftFinancialSummary
        readings={readings}
        collections={collections}
        totalSales={shift.total_sales}
        totalCollections={shift.total_collections}
        discrepancy={shift.discrepancy}
        threshold={shift.threshold}
        flagged={shift.flagged}
      />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Permitted Audit History</h2>
        {auditRes.ok ? (
          <AuditTimeline items={auditRes.data.items} nextCursor={auditRes.data.next_cursor} />
        ) : (
          <RpcErrorBanner code={auditRes.code} message={auditRes.message} />
        )}
      </section>
    </div>
  );
}
