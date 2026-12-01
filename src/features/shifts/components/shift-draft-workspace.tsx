"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  previewMeterSalesAction,
  previewReconciliationAction,
  saveShiftDraftAction,
  submitShiftAction,
} from "@/features/shifts/actions";
import { AuditTimeline } from "@/components/shifts/audit-timeline";
import { ConfirmDialog } from "@/components/shifts/confirm-dialog";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { ShiftFinancialSummary } from "@/components/shifts/shift-financial-summary";
import { ShiftStatusBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import {
  collectionsInputSchema,
  draftReadingsArraySchema,
  type AuditDto,
  type CollectionsInputDto,
  type MeterPreviewDto,
  type ReconciliationPreviewDto,
  type ShiftDetailDto,
} from "@/types/contracts";
import {
  classifyDiscrepancy,
  discrepancyLabel,
  formatLitres,
  formatMoneyInr,
  formatUtcTimestamp,
} from "@/lib/shifts/presentation";

function buildInitialReadingsMap(detail: ShiftDetailDto): Record<string, string> {
  const map: Record<string, string> = {};
  for (const r of detail.readings) {
    map[r.nozzle_id] = r.closing ?? "";
  }
  return map;
}

function buildInitialCollections(detail: ShiftDetailDto): CollectionsInputDto {
  return {
    cash: detail.collections?.cash ?? "0.00",
    upi: detail.collections?.upi ?? "0.00",
    card: detail.collections?.card ?? "0.00",
  };
}

export function ShiftDraftWorkspace({
  initialDetail,
  initialAudit = [],
}: {
  initialDetail: ShiftDetailDto;
  initialAudit?: ReadonlyArray<AuditDto>;
}) {
  const router = useRouter();
  const [detail, setDetail] = React.useState<ShiftDetailDto>(initialDetail);
  const [closingInputs, setClosingInputs] = React.useState<Record<string, string>>(() =>
    buildInitialReadingsMap(initialDetail),
  );
  const [collectionsInput, setCollectionsInput] = React.useState<CollectionsInputDto>(() =>
    buildInitialCollections(initialDetail),
  );

  const [meterPreview, setMeterPreview] = React.useState<MeterPreviewDto | null>(null);
  const [reconciliationPreview, setReconciliationPreview] =
    React.useState<ReconciliationPreviewDto | null>(null);
  const [previewStale, setPreviewStale] = React.useState(false);

  const [pendingAction, setPendingAction] = React.useState<
    null | "meter" | "reconcile" | "save" | "submit"
  >(null);
  const [error, setError] = React.useState<{ code: string; message: string } | null>(null);
  const [statusNotice, setStatusNotice] = React.useState<string | null>(null);
  const [submitDialogOpen, setSubmitDialogOpen] = React.useState(false);

  const saveKeyRef = React.useRef<{ signature: string; requestId: string } | null>(null);
  const submitKeyRef = React.useRef<{ signature: string; requestId: string } | null>(null);

  const isEditable = detail.shift.status === "OPEN" || detail.shift.status === "RETURNED";

  const hasUnsavedChanges = React.useMemo(() => {
    for (const r of detail.readings) {
      if ((closingInputs[r.nozzle_id] ?? "") !== (r.closing ?? "")) {
        return true;
      }
    }
    const persistedCash = detail.collections?.cash ?? "";
    const persistedUpi = detail.collections?.upi ?? "";
    const persistedCard = detail.collections?.card ?? "";
    if (!detail.collections) {
      return true;
    }
    return (
      collectionsInput.cash !== persistedCash ||
      collectionsInput.upi !== persistedUpi ||
      collectionsInput.card !== persistedCard
    );
  }, [detail, closingInputs, collectionsInput]);

  function getStableRequestId(
    ref: React.MutableRefObject<{ signature: string; requestId: string } | null>,
    signature: string,
  ): string {
    if (!ref.current || ref.current.signature !== signature) {
      ref.current = { signature, requestId: crypto.randomUUID() };
    }
    return ref.current.requestId;
  }

  function updateClosing(nozzleId: string, value: string) {
    setClosingInputs((prev) => ({ ...prev, [nozzleId]: value }));
    setPreviewStale(true);
    setStatusNotice(null);
  }

  function updateCollection(channel: keyof CollectionsInputDto, value: string) {
    setCollectionsInput((prev) => ({ ...prev, [channel]: value }));
    setPreviewStale(true);
    setStatusNotice(null);
  }

  function parseReadingsPayload() {
    const payload = detail.readings.map((r) => ({
      nozzle_id: r.nozzle_id,
      closing: (closingInputs[r.nozzle_id] ?? "").trim(),
    }));
    const parsed = draftReadingsArraySchema.safeParse(payload);
    if (!parsed.success) {
      return {
        ok: false as const,
        message:
          "Every nozzle requires a valid non-negative closing decimal (up to 9 digits and 3 decimal places).",
      };
    }
    return { ok: true as const, data: parsed.data };
  }

  function parseCollectionsPayload() {
    const payload: CollectionsInputDto = {
      cash: collectionsInput.cash.trim(),
      upi: collectionsInput.upi.trim(),
      card: collectionsInput.card.trim(),
    };
    const parsed = collectionsInputSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        ok: false as const,
        message: "Cash, UPI, and Card must all be non-negative decimals with up to 2 decimal places.",
      };
    }
    return { ok: true as const, data: parsed.data };
  }

  async function handlePreviewMeterSales() {
    setError(null);
    setStatusNotice(null);
    const readings = parseReadingsPayload();
    if (!readings.ok) {
      setError({ code: "INVALID_INPUT", message: readings.message });
      return;
    }
    setPendingAction("meter");
    try {
      const res = await previewMeterSalesAction(detail.shift.id, detail.shift.version, readings.data);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setMeterPreview(res.data);
      setReconciliationPreview(null);
      setPreviewStale(false);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to preview meter sales right now." });
    } finally {
      setPendingAction(null);
    }
  }

  async function handlePreviewReconciliation() {
    setError(null);
    setStatusNotice(null);
    const readings = parseReadingsPayload();
    if (!readings.ok) {
      setError({ code: "INVALID_INPUT", message: readings.message });
      return;
    }
    const cols = parseCollectionsPayload();
    if (!cols.ok) {
      setError({ code: "INVALID_INPUT", message: cols.message });
      return;
    }
    setPendingAction("reconcile");
    try {
      const res = await previewReconciliationAction(
        detail.shift.id,
        detail.shift.version,
        readings.data,
        cols.data,
      );
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setReconciliationPreview(res.data);
      setMeterPreview(null);
      setPreviewStale(false);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to preview reconciliation right now." });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleSaveDraft() {
    setError(null);
    setStatusNotice(null);
    const readings = parseReadingsPayload();
    if (!readings.ok) {
      setError({ code: "INVALID_INPUT", message: readings.message });
      return;
    }
    const cols = parseCollectionsPayload();
    if (!cols.ok) {
      setError({ code: "INVALID_INPUT", message: cols.message });
      return;
    }
    const signature = JSON.stringify({
      id: detail.shift.id,
      version: detail.shift.version,
      readings: readings.data,
      collections: cols.data,
    });
    const requestId = getStableRequestId(saveKeyRef, signature);
    setPendingAction("save");
    try {
      const res = await saveShiftDraftAction(
        requestId,
        detail.shift.id,
        detail.shift.version,
        readings.data,
        cols.data,
      );
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setDetail(res.data);
      setClosingInputs(buildInitialReadingsMap(res.data));
      setCollectionsInput(buildInitialCollections(res.data));
      setPreviewStale(false);
      setMeterPreview(null);
      setReconciliationPreview(null);
      setStatusNotice(`Draft saved at version ${res.data.shift.version}.`);
      router.refresh();
    } catch {
      setError({ code: "INTERNAL", message: "Unable to save draft right now." });
    } finally {
      setPendingAction(null);
    }
  }

  async function handleConfirmSubmit() {
    setError(null);
    setStatusNotice(null);
    const signature = JSON.stringify({
      id: detail.shift.id,
      version: detail.shift.version,
    });
    const requestId = getStableRequestId(submitKeyRef, signature);
    setPendingAction("submit");
    try {
      const res = await submitShiftAction(requestId, detail.shift.id, detail.shift.version);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        setSubmitDialogOpen(false);
        return;
      }
      setDetail(res.data);
      setClosingInputs(buildInitialReadingsMap(res.data));
      setCollectionsInput(buildInitialCollections(res.data));
      setSubmitDialogOpen(false);
      setStatusNotice("Shift submitted for manager review.");
      router.refresh();
    } catch {
      setError({ code: "INTERNAL", message: "Unable to submit shift right now." });
      setSubmitDialogOpen(false);
    } finally {
      setPendingAction(null);
    }
  }

  const persistedReadyForSubmit =
    detail.readings.length > 0 &&
    detail.readings.every((r) => r.closing !== null) &&
    detail.collections !== null &&
    !hasUnsavedChanges;

  const activePreviewReadings = !previewStale
    ? (reconciliationPreview?.readings ?? meterPreview?.readings ?? detail.readings)
    : detail.readings;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-xl font-semibold text-slate-900">
                Shift #{detail.shift.shift_number}
              </h2>
              <ShiftStatusBadge status={detail.shift.status} />
              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                v{detail.shift.version}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              Opened {formatUtcTimestamp(detail.shift.opened_at)} · Snapshotted threshold INR{" "}
              {detail.shift.threshold}
            </p>
          </div>
          {isEditable && hasUnsavedChanges && (
            <span className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900">
              Unsaved local changes
            </span>
          )}
        </div>

        {detail.shift.status === "RETURNED" && detail.shift.review_remark && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-semibold">Returned by manager for correction</p>
            <p className="mt-1">{detail.shift.review_remark}</p>
            {detail.shift.reviewed_at && (
              <p className="mt-1 text-xs text-amber-800">
                Reviewed {formatUtcTimestamp(detail.shift.reviewed_at)}
              </p>
            )}
          </div>
        )}
      </section>

      {error && <RpcErrorBanner code={error.code} message={error.message} />}
      {statusNotice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-900"
        >
          {statusNotice}
        </div>
      )}

      {isEditable ? (
        <>
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h3 className="text-base font-semibold text-slate-900">1. Closing Meter Readings</h3>
            <p className="mt-1 text-xs text-slate-600">
              Enter closing readings as exact decimal strings (up to 3 decimal places). Server
              calculations use snapshotted opening values and nozzle prices.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                  <tr>
                    <th className="px-3 py-3">Nozzle</th>
                    <th className="px-3 py-3">Product</th>
                    <th className="px-3 py-3">Opening (L)</th>
                    <th className="px-3 py-3">Closing (L)</th>
                    <th className="px-3 py-3">Price</th>
                    <th className="px-3 py-3">Litres (Server)</th>
                    <th className="px-3 py-3">Sales (Server)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {activePreviewReadings.map((row) => (
                    <tr key={row.nozzle_id}>
                      <td className="px-3 py-3 font-semibold text-slate-900">{row.code}</td>
                      <td className="px-3 py-3 text-slate-700">{row.product}</td>
                      <td className="px-3 py-3 font-mono text-xs">{row.opening}</td>
                      <td className="px-3 py-2">
                        <label htmlFor={`closing-${row.nozzle_id}`} className="sr-only">
                          Closing reading for {row.code}
                        </label>
                        <input
                          id={`closing-${row.nozzle_id}`}
                          type="text"
                          inputMode="decimal"
                          value={closingInputs[row.nozzle_id] ?? ""}
                          onChange={(e) => updateClosing(row.nozzle_id, e.target.value)}
                          placeholder={row.opening}
                          disabled={pendingAction !== null}
                          className="font-mono text-sm"
                        />
                      </td>
                      <td className="px-3 py-3 font-mono text-xs">INR {row.price}</td>
                      <td className="px-3 py-3 font-mono text-xs">
                        {previewStale ? "Stale" : row.litres ?? "—"}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs font-semibold">
                        {previewStale ? "Stale" : formatMoneyInr(row.sales)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h3 className="text-base font-semibold text-slate-900">2. Payment Collections</h3>
            <p className="mt-1 text-xs text-slate-600">
              All three collection channels must be explicitly entered (use 0.00 when zero).
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="collection-cash">Cash (INR)</label>
                <input
                  id="collection-cash"
                  type="text"
                  inputMode="decimal"
                  value={collectionsInput.cash}
                  onChange={(e) => updateCollection("cash", e.target.value)}
                  disabled={pendingAction !== null}
                  className="font-mono text-sm"
                />
              </div>
              <div>
                <label htmlFor="collection-upi">UPI (INR)</label>
                <input
                  id="collection-upi"
                  type="text"
                  inputMode="decimal"
                  value={collectionsInput.upi}
                  onChange={(e) => updateCollection("upi", e.target.value)}
                  disabled={pendingAction !== null}
                  className="font-mono text-sm"
                />
              </div>
              <div>
                <label htmlFor="collection-card">Card (INR)</label>
                <input
                  id="collection-card"
                  type="text"
                  inputMode="decimal"
                  value={collectionsInput.card}
                  onChange={(e) => updateCollection("card", e.target.value)}
                  disabled={pendingAction !== null}
                  className="font-mono text-sm"
                />
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-slate-900">
                3. Server Previews, Save & Submission
              </h3>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={pendingAction !== null}
                  onClick={handlePreviewMeterSales}
                >
                  {pendingAction === "meter" ? "Previewing…" : "Preview Meter Sales"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pendingAction !== null}
                  onClick={handlePreviewReconciliation}
                >
                  {pendingAction === "reconcile" ? "Reconciling…" : "Preview Reconciliation"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={pendingAction !== null}
                  onClick={handleSaveDraft}
                >
                  {pendingAction === "save" ? "Saving…" : "Save Draft"}
                </Button>
                <Button
                  type="button"
                  disabled={pendingAction !== null || !persistedReadyForSubmit}
                  onClick={() => setSubmitDialogOpen(true)}
                >
                  Submit Shift
                </Button>
              </div>
            </div>

            {!persistedReadyForSubmit && (
              <p className="text-xs text-slate-600">
                Save your complete readings and collection channels before submitting this shift.
              </p>
            )}

            {previewStale && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Inputs changed after the last server preview. Run Preview or Save Draft to update
                authoritative calculations.
              </p>
            )}

            {!previewStale && meterPreview && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <p className="font-semibold text-slate-900">Meter Sales Preview (Server)</p>
                <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Total litres</dt>
                    <dd className="font-mono font-semibold">
                      {formatLitres(meterPreview.total_litres)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Total sales</dt>
                    <dd className="font-mono font-semibold">
                      {formatMoneyInr(meterPreview.total_sales)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-2 text-xs text-slate-600">
                  Enter collections and choose Preview Reconciliation to check discrepancy.
                </p>
              </div>
            )}

            {!previewStale && reconciliationPreview && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <p className="font-semibold text-slate-900">Reconciliation Preview (Server)</p>
                <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Total litres</dt>
                    <dd className="font-mono">{formatLitres(reconciliationPreview.total_litres)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Total sales</dt>
                    <dd className="font-mono">{formatMoneyInr(reconciliationPreview.total_sales)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Total collections</dt>
                    <dd className="font-mono">
                      {formatMoneyInr(reconciliationPreview.total_collections)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Discrepancy</dt>
                    <dd className="font-mono font-semibold">
                      {formatMoneyInr(reconciliationPreview.discrepancy)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Threshold snapshot</dt>
                    <dd className="font-mono">{formatMoneyInr(reconciliationPreview.threshold)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Outcome</dt>
                    <dd className="font-semibold">
                      {discrepancyLabel(
                        classifyDiscrepancy(reconciliationPreview.discrepancy),
                        reconciliationPreview.flagged,
                      )}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Persisted Draft Summary</h3>
            <ShiftFinancialSummary
              readings={detail.readings}
              collections={detail.collections}
              totalSales={detail.shift.total_sales}
              totalCollections={detail.shift.total_collections}
              discrepancy={detail.shift.discrepancy}
              threshold={detail.shift.threshold}
              flagged={detail.shift.flagged}
            />
          </section>
        </>
      ) : (
        <ShiftFinancialSummary
          readings={detail.readings}
          collections={detail.collections}
          totalSales={detail.shift.total_sales}
          totalCollections={detail.shift.total_collections}
          discrepancy={detail.shift.discrepancy}
          threshold={detail.shift.threshold}
          flagged={detail.shift.flagged}
        />
      )}

      {initialAudit.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-base font-semibold text-slate-900">Shift Audit History</h3>
          <AuditTimeline items={initialAudit} nextCursor={null} />
        </section>
      )}

      <ConfirmDialog
        open={submitDialogOpen}
        title="Submit shift for manager review"
        description={`Submit Shift #${detail.shift.shift_number}? Once submitted, readings and collections become read-only unless a manager returns the shift.`}
        confirmLabel="Submit shift"
        pending={pendingAction === "submit"}
        onCancel={() => setSubmitDialogOpen(false)}
        onConfirm={handleConfirmSubmit}
      >
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
          <p>Total sales: {formatMoneyInr(detail.shift.total_sales)}</p>
          <p>Total collections: {formatMoneyInr(detail.shift.total_collections)}</p>
          <p>Discrepancy: {formatMoneyInr(detail.shift.discrepancy)}</p>
        </div>
      </ConfirmDialog>
    </div>
  );
}
