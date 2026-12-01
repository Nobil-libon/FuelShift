"use client";

import * as React from "react";
import Link from "next/link";
import { fetchShiftHistoryAction } from "@/features/shifts/actions";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { ShiftStatusBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import { formatMoneyInr, formatUtcTimestamp } from "@/lib/shifts/presentation";
import type { ShiftStatus, ShiftSummaryDto } from "@/types/contracts";

const STATUS_FILTERS: ReadonlyArray<{ label: string; value: ShiftStatus | "ALL" }> = [
  { label: "All", value: "ALL" },
  { label: "Open", value: "OPEN" },
  { label: "Returned", value: "RETURNED" },
  { label: "Submitted", value: "SUBMITTED" },
  { label: "Approved", value: "APPROVED" },
];

export function ShiftHistoryBrowser({
  initialItems,
  initialNextCursor,
  initialError,
  detailBasePath,
}: {
  initialItems: ReadonlyArray<ShiftSummaryDto>;
  initialNextCursor: string | null;
  initialError?: { code: string; message: string } | null;
  detailBasePath: string;
}) {
  const [items, setItems] = React.useState<ReadonlyArray<ShiftSummaryDto>>(initialItems);
  const [nextCursor, setNextCursor] = React.useState<string | null>(initialNextCursor);
  const [statusFilter, setStatusFilter] = React.useState<ShiftStatus | "ALL">("ALL");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<{ code: string; message: string } | null>(
    initialError ?? null,
  );

  async function applyFilter(nextStatus: ShiftStatus | "ALL") {
    setStatusFilter(nextStatus);
    setLoading(true);
    setError(null);
    try {
      const res = await fetchShiftHistoryAction(
        nextStatus === "ALL" ? null : nextStatus,
        null,
        20,
      );
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setItems(res.data.items);
      setNextCursor(res.data.next_cursor);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to load shift history." });
    } finally {
      setLoading(false);
    }
  }

  async function loadMore() {
    if (!nextCursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchShiftHistoryAction(
        statusFilter === "ALL" ? null : statusFilter,
        nextCursor,
        20,
      );
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setItems((prev) => [...prev, ...res.data.items]);
      setNextCursor(res.data.next_cursor);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to load more shifts." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter shift status">
          {STATUS_FILTERS.map((f) => (
            <Button
              key={f.value}
              type="button"
              variant={statusFilter === f.value ? "default" : "outline"}
              disabled={loading}
              onClick={() => applyFilter(f.value)}
            >
              {f.label}
            </Button>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => applyFilter(statusFilter)}
        >
          {loading ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {error && <RpcErrorBanner code={error.code} message={error.message} />}

      {items.length === 0 && !error ? (
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          No shifts match this filter.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Shift</th>
                <th className="px-4 py-3">Opened</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Sales</th>
                <th className="px-4 py-3">Collections</th>
                <th className="px-4 py-3">Discrepancy</th>
                <th className="px-4 py-3">Submitted / Reviewed</th>
                <th className="px-4 py-3 text-right">View</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map((shift) => (
                <tr key={shift.id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    #{shift.shift_number}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {formatUtcTimestamp(shift.opened_at)}
                  </td>
                  <td className="px-4 py-3">
                    <ShiftStatusBadge status={shift.status} />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {formatMoneyInr(shift.total_sales)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {formatMoneyInr(shift.total_collections)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {formatMoneyInr(shift.discrepancy)}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {formatUtcTimestamp(shift.reviewed_at ?? shift.submitted_at)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`${detailBasePath}/${shift.id}`}
                      className="font-semibold text-teal-800 hover:underline"
                    >
                      Details
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nextCursor && (
        <div>
          <Button type="button" variant="outline" disabled={loading} onClick={loadMore}>
            {loading ? "Loading…" : "Load older shifts"}
          </Button>
        </div>
      )}
    </div>
  );
}
