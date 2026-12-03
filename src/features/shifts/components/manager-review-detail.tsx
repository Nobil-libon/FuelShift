"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  approveShiftAction,
  fetchManagerShiftReviewDetailAction,
  returnShiftAction,
} from "@/features/shifts/actions";
import { AuditTimeline } from "@/components/shifts/audit-timeline";
import { ConfirmDialog } from "@/components/shifts/confirm-dialog";
import { ExportShiftPdfButton } from "@/components/shifts/export-shift-pdf-button";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { ShiftFinancialSummary } from "@/components/shifts/shift-financial-summary";
import { ShiftStatusBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import { reviewRemarkSchema, type ManagerShiftReviewDetailDto } from "@/types/contracts";
import {
  classifyDiscrepancy,
  discrepancyLabel,
  formatMoneyInr,
  formatUtcTimestamp,
  shortUuid,
} from "@/lib/shifts/presentation";

export function ManagerReviewDetailPanel({
  initialReview,
}: {
  initialReview: ManagerShiftReviewDetailDto;
}) {
  const router = useRouter();
  const [review, setReview] = React.useState<ManagerShiftReviewDetailDto>(initialReview);
  const [remark, setRemark] = React.useState("");
  const [pendingDecision, setPendingDecision] = React.useState<null | "return" | "approve">(null);
  const [confirmMode, setConfirmMode] = React.useState<null | "return" | "approve">(null);
  const [loadingAuditMore, setLoadingAuditMore] = React.useState(false);
  const [error, setError] = React.useState<{ code: string; message: string } | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const intentRef = React.useRef<{ signature: string; requestId: string } | null>(null);
  function getStableRequestId(signature: string): string {
    if (!intentRef.current || intentRef.current.signature !== signature) {
      intentRef.current = { signature, requestId: crypto.randomUUID() };
    }
    return intentRef.current.requestId;
  }

  const trimmedRemark = remark.trim();
  const remarkValid = reviewRemarkSchema.safeParse(remark).success;
  const remainingChars = Math.max(0, 500 - trimmedRemark.length);
  const { shift } = review.detail;
  const canDecide = shift.status === "SUBMITTED" && pendingDecision === null;

  function openConfirm(mode: "return" | "approve") {
    setError(null);
    if (!remarkValid) {
      setError({
        code: "INVALID_INPUT",
        message: "A trimmed review remark between 1 and 500 characters is required.",
      });
      return;
    }
    setConfirmMode(mode);
  }

  async function executeDecision() {
    if (!confirmMode) return;
    const mode = confirmMode;
    const signature = JSON.stringify({
      op: mode,
      id: shift.id,
      version: shift.version,
      remark: trimmedRemark,
    });
    const requestId = getStableRequestId(signature);
    setPendingDecision(mode);
    setError(null);
    setNotice(null);
    try {
      const res =
        mode === "return"
          ? await returnShiftAction(requestId, shift.id, shift.version, trimmedRemark)
          : await approveShiftAction(requestId, shift.id, shift.version, trimmedRemark);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        setConfirmMode(null);
        return;
      }
      setConfirmMode(null);
      setRemark("");
      const refreshed = await fetchManagerShiftReviewDetailAction(shift.id);
      if (refreshed.ok) {
        setReview(refreshed.data);
      } else {
        setReview((prev) => ({ ...prev, detail: res.data }));
      }
      setNotice(
        mode === "approve"
          ? `Shift #${res.data.shift.shift_number} approved and permanently locked.`
          : `Shift #${res.data.shift.shift_number} returned to attendant for correction.`,
      );
      router.refresh();
    } catch {
      setError({ code: "INTERNAL", message: "Unable to complete manager review action." });
      setConfirmMode(null);
    } finally {
      setPendingDecision(null);
    }
  }

  async function loadMoreAudit() {
    const cursor = review.audit.next_cursor;
    if (!cursor || loadingAuditMore) return;
    setLoadingAuditMore(true);
    try {
      const res = await fetchManagerShiftReviewDetailAction(shift.id, cursor, 20);
      if (res.ok) {
        setReview((prev) => ({
          ...res.data,
          audit: {
            items: [...prev.audit.items, ...res.data.audit.items],
            next_cursor: res.data.audit.next_cursor,
          },
        }));
      }
    } finally {
      setLoadingAuditMore(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-xl font-semibold text-slate-900">
                Shift #{shift.shift_number}
              </h2>
              <ShiftStatusBadge status={shift.status} />
              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                v{shift.version}
              </span>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              Attendant:{" "}
              <span className="font-medium text-slate-900">
                {review.attendant?.full_name ?? shortUuid(shift.attendant_id)}
              </span>{" "}
              · Opened {formatUtcTimestamp(shift.opened_at)} · Submitted{" "}
              {formatUtcTimestamp(shift.submitted_at)}
            </p>
            {shift.reviewed_at && (
              <p className="mt-1 text-sm text-slate-600">
                Reviewed by{" "}
                <span className="font-medium text-slate-900">
                  {review.reviewer?.full_name ?? shortUuid(shift.reviewed_by)}
                </span>{" "}
                on {formatUtcTimestamp(shift.reviewed_at)}
                {shift.review_remark ? ` — "${shift.review_remark}"` : ""}
              </p>
            )}
          </div>
          <ExportShiftPdfButton shiftId={shift.id} shiftNumber={shift.shift_number} />
        </div>

        {shift.status === "APPROVED" && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-950">
            This shift is approved and permanently immutable. Readings, collections, financial
            totals, snapshots, and review status cannot be modified.
          </div>
        )}
      </section>

      {error && <RpcErrorBanner code={error.code} message={error.message} />}
      {notice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-900"
        >
          {notice}
        </div>
      )}

      <ShiftFinancialSummary
        readings={review.detail.readings}
        collections={review.detail.collections}
        totalSales={shift.total_sales}
        totalCollections={shift.total_collections}
        discrepancy={shift.discrepancy}
        threshold={shift.threshold}
        flagged={shift.flagged}
      />

      {shift.status === "SUBMITTED" && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h3 className="text-base font-semibold text-slate-900">Manager Decision</h3>
          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="review-remark">Review / Approval Remark (required, 1–500 chars)</label>
              <span className="text-xs text-slate-500">
                {trimmedRemark.length}/500 trimmed ({remainingChars} remaining)
              </span>
            </div>
            <textarea
              id="review-remark"
              rows={3}
              maxLength={550}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              disabled={!canDecide}
              placeholder="Enter reason for returning or verification note for approving..."
              className="mt-1 w-full rounded-lg border border-slate-400 bg-white p-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800"
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={!canDecide || !remarkValid}
              onClick={() => openConfirm("return")}
            >
              Return shift to attendant
            </Button>
            <Button
              type="button"
              disabled={!canDecide || !remarkValid}
              onClick={() => openConfirm("approve")}
            >
              Approve shift permanently
            </Button>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h3 className="text-base font-semibold text-slate-900">Shift Audit Timeline</h3>
        <AuditTimeline
          items={review.audit.items}
          nextCursor={review.audit.next_cursor}
          loadingMore={loadingAuditMore}
          onLoadMore={loadMoreAudit}
        />
      </section>

      <ConfirmDialog
        open={confirmMode !== null}
        title={
          confirmMode === "approve"
            ? `Approve Shift #${shift.shift_number}`
            : `Return Shift #${shift.shift_number}`
        }
        description={
          confirmMode === "approve"
            ? "Approving permanently locks this shift and enables opening the next shift. Confirm persisted financial totals below."
            : "Returning sends the shift back to its original attendant for draft correction while keeping current readings and collections."
        }
        confirmLabel={confirmMode === "approve" ? "Confirm permanent approval" : "Confirm return"}
        pending={pendingDecision !== null}
        onCancel={() => setConfirmMode(null)}
        onConfirm={executeDecision}
      >
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
          <p>Total sales: {formatMoneyInr(shift.total_sales)}</p>
          <p>Total collections: {formatMoneyInr(shift.total_collections)}</p>
          <p>
            Discrepancy: {formatMoneyInr(shift.discrepancy)} (
            {discrepancyLabel(classifyDiscrepancy(shift.discrepancy), shift.flagged)})
          </p>
          <p className="pt-1 font-medium text-slate-800">Remark: {trimmedRemark}</p>
        </div>
      </ConfirmDialog>
    </div>
  );
}
