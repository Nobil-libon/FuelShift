"use client";

import * as React from "react";
import Link from "next/link";
import { fetchManagerDailySummaryAction } from "@/features/shifts/actions";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { BooleanBadge, ShiftStatusBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import { ProductSalesChart } from "@/features/dashboard/components/product-sales-chart";
import {
  formatIstCalendarDate,
  formatMoneyInr,
  formatUtcTimestamp,
  shiftCalendarDate,
} from "@/lib/shifts/presentation";
import { dailyDateStringSchema, type ManagerDailySummaryDto } from "@/types/contracts";

export function DailySummarySection({
  initialSummary,
  initialError,
  initialRequestedDate,
  todayIstDate,
}: {
  initialSummary: ManagerDailySummaryDto | null;
  initialError: { code: string; message: string } | null;
  initialRequestedDate: string;
  todayIstDate: string;
}) {
  const [summary, setSummary] = React.useState<ManagerDailySummaryDto | null>(initialSummary);
  const [selectedDate, setSelectedDate] = React.useState<string>(
    initialSummary?.date ?? initialRequestedDate,
  );
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<{ code: string; message: string } | null>(initialError);

  const yesterdayIstDate = React.useMemo(
    () => shiftCalendarDate(todayIstDate, -1),
    [todayIstDate],
  );

  async function loadForDate(nextDate: string) {
    const parsed = dailyDateStringSchema.safeParse(nextDate);
    setSelectedDate(nextDate);
    if (!parsed.success) {
      setError({
        code: "INVALID_INPUT",
        message: "Select a valid calendar date in YYYY-MM-DD format.",
      });
      return;
    }

    setLoading(true);
    setError(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("date", parsed.data);
      window.history.replaceState(null, "", url.toString());
    }

    try {
      const res = await fetchManagerDailySummaryAction(parsed.data);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setSummary(res.data);
      setSelectedDate(res.data.date);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to load daily summary." });
    } finally {
      setLoading(false);
    }
  }

  const counts = summary?.counts ?? {
    total: 0,
    approved: 0,
    submitted: 0,
    returned: 0,
    open: 0,
    unapproved: 0,
  };
  const totals = summary?.approved_totals ?? null;

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="daily-summary-heading"
        className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="daily-summary-heading" className="text-lg font-semibold text-slate-900">
                Daily Summary Across Shifts
              </h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                Asia/Kolkata (IST)
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {dailyDateStringSchema.safeParse(selectedDate).success
                ? `Showing station shifts opened on ${formatIstCalendarDate(selectedDate)} (00:00–23:59 IST).`
                : "Select a valid IST date to inspect shift totals."}
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="daily-summary-date" className="block text-xs font-medium text-slate-700">
                Select Date
              </label>
              <input
                id="daily-summary-date"
                type="date"
                value={selectedDate}
                disabled={loading}
                onChange={(e) => {
                  if (e.target.value) {
                    void loadForDate(e.target.value);
                  }
                }}
                className="mt-1 min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800"
              />
            </div>
            <Button
              type="button"
              variant={selectedDate === todayIstDate ? "default" : "outline"}
              disabled={loading}
              onClick={() => void loadForDate(todayIstDate)}
            >
              Today
            </Button>
            <Button
              type="button"
              variant={selectedDate === yesterdayIstDate ? "default" : "outline"}
              disabled={loading}
              onClick={() => void loadForDate(yesterdayIstDate)}
            >
              Yesterday
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => void loadForDate(selectedDate)}
            >
              {loading ? "Loading…" : "Refresh"}
            </Button>
          </div>
        </div>

        {error && <RpcErrorBanner code={error.code} message={error.message} />}

        {/* Shift counts across all statuses */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-medium text-slate-600">Total Shifts</p>
            <p className="mt-1 text-xl font-bold text-slate-900">{counts.total}</p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
            <p className="text-xs font-medium text-emerald-900">Approved</p>
            <p className="mt-1 text-xl font-bold text-emerald-950">{counts.approved}</p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
            <p className="text-xs font-medium text-amber-900">Submitted</p>
            <p className="mt-1 text-xl font-bold text-amber-950">{counts.submitted}</p>
          </div>
          <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-3">
            <p className="text-xs font-medium text-orange-900">Returned</p>
            <p className="mt-1 text-xl font-bold text-orange-950">{counts.returned}</p>
          </div>
          <div className="col-span-2 rounded-xl border border-sky-200 bg-sky-50/70 p-3 sm:col-span-1">
            <p className="text-xs font-medium text-sky-900">Open</p>
            <p className="mt-1 text-xl font-bold text-sky-950">{counts.open}</p>
          </div>
        </div>

        {counts.unapproved > 0 && (
          <div
            role="note"
            className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs font-medium text-amber-950"
          >
            Incomplete / Unapproved Shifts Excluded from Financial Totals: {counts.unapproved} shift
            {counts.unapproved === 1 ? "" : "s"} ({counts.submitted} submitted, {counts.returned}{" "}
            returned, {counts.open} open) appear in the table below with an{" "}
            <span className="font-bold">Excluded</span> badge and are not included in Approved
            Financial Totals.
          </div>
        )}

        {/* Approved financial totals */}
        {totals && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Approved Financial Totals ({counts.approved} approved shift
                {counts.approved === 1 ? "" : "s"})
              </h3>
              {totals.flagged_count > 0 && (
                <BooleanBadge
                  active={true}
                  trueLabel={`${totals.flagged_count} FLAGGED APPROVED SHIFT${totals.flagged_count === 1 ? "" : "S"}`}
                  falseLabel="NONE FLAGGED"
                  warnOnTrue
                />
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4">
                <p className="text-xs font-semibold uppercase text-teal-900">Petrol Sales</p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900">
                  INR {totals.petrol_sales}
                </p>
                <p className="mt-0.5 font-mono text-xs text-slate-600">
                  {totals.petrol_litres} L
                </p>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4">
                <p className="text-xs font-semibold uppercase text-amber-900">Diesel Sales</p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900">
                  INR {totals.diesel_sales}
                </p>
                <p className="mt-0.5 font-mono text-xs text-slate-600">
                  {totals.diesel_litres} L
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase text-slate-700">Overall Sales</p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900">
                  INR {totals.total_sales}
                </p>
                <p className="mt-0.5 font-mono text-xs text-slate-600">
                  {totals.total_litres} L total
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase text-slate-700">Total Discrepancy</p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900">
                  INR {totals.total_discrepancy}
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  Collections − Sales (approved)
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="grid gap-3 text-sm sm:grid-cols-4">
                <div>
                  <p className="text-xs text-slate-600">Cash Collections</p>
                  <p className="mt-0.5 font-mono font-semibold text-slate-900">INR {totals.cash}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-600">UPI Collections</p>
                  <p className="mt-0.5 font-mono font-semibold text-slate-900">INR {totals.upi}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-600">Card Collections</p>
                  <p className="mt-0.5 font-mono font-semibold text-slate-900">INR {totals.card}</p>
                </div>
                <div className="border-t border-slate-200 pt-2 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
                  <p className="text-xs font-semibold text-slate-700">Total Collections</p>
                  <p className="mt-0.5 font-mono text-base font-bold text-slate-900">
                    INR {totals.total_collections}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Shifts belonging to selected date */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Shifts on {selectedDate} (IST)
          </h3>

          {!summary || summary.shifts.length === 0 ? (
            <p className="mt-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-sm text-slate-600">
              No shifts opened on {selectedDate} (Asia/Kolkata).
            </p>
          ) : (
            <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">Shift</th>
                    <th className="px-3 py-2.5">Attendant</th>
                    <th className="px-3 py-2.5">Opened (IST)</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Daily Totals</th>
                    <th className="px-3 py-2.5">Sales</th>
                    <th className="px-3 py-2.5">Collections</th>
                    <th className="px-3 py-2.5">Discrepancy</th>
                    <th className="px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {summary.shifts.map(({ shift, attendant_name, included_in_approved_totals }) => (
                    <tr key={shift.id}>
                      <td className="px-3 py-2.5 font-semibold text-slate-900">
                        #{shift.shift_number}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-700">
                        {attendant_name ?? shift.attendant_id.slice(0, 8)}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">
                        {formatUtcTimestamp(shift.opened_at)}
                      </td>
                      <td className="px-3 py-2.5">
                        <ShiftStatusBadge status={shift.status} />
                      </td>
                      <td className="px-3 py-2.5">
                        {included_in_approved_totals ? (
                          <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                            Included
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                            Excluded (Unapproved)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs">
                        {formatMoneyInr(shift.total_sales)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs">
                        {formatMoneyInr(shift.total_collections)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs">
                        {formatMoneyInr(shift.discrepancy)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Link
                          href={`/manager/reviews/${shift.id}`}
                          className="font-semibold text-teal-800 hover:underline"
                        >
                          Inspect
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {summary?.shifts_truncated && (
            <p className="mt-2 text-xs text-slate-500">
              Showing most recent 200 shifts for this date; financial totals above reflect all
              approved shifts on {summary.date}.
            </p>
          )}
        </div>
      </section>

      <ProductSalesChart
        approvedTotals={totals}
        selectedDate={selectedDate}
        approvedCount={counts.approved}
        unapprovedCount={counts.unapproved}
        loading={loading}
        error={error}
      />
    </div>
  );
}
