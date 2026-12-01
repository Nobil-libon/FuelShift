"use client";

import * as React from "react";
import Link from "next/link";
import { fetchManagerPendingReviewsAction } from "@/features/shifts/actions";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { BooleanBadge, ShiftStatusBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import { formatMoneyInr, formatUtcTimestamp, shortUuid } from "@/lib/shifts/presentation";
import type { ManagerPendingReviewItemDto } from "@/types/contracts";

export function PendingReviewsQueue({
  initialItems,
  initialNextCursor,
  initialError,
}: {
  initialItems: ReadonlyArray<ManagerPendingReviewItemDto>;
  initialNextCursor: string | null;
  initialError?: { code: string; message: string } | null;
}) {
  const [items, setItems] =
    React.useState<ReadonlyArray<ManagerPendingReviewItemDto>>(initialItems);
  const [nextCursor, setNextCursor] = React.useState<string | null>(initialNextCursor);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<{ code: string; message: string } | null>(
    initialError ?? null,
  );

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchManagerPendingReviewsAction(null, 20);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setItems(res.data.items);
      setNextCursor(res.data.next_cursor);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to refresh pending reviews." });
    } finally {
      setLoading(false);
    }
  }

  async function loadMore() {
    if (!nextCursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchManagerPendingReviewsAction(nextCursor, 20);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setItems((prev) => [...prev, ...res.data.items]);
      setNextCursor(res.data.next_cursor);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to load more pending shifts." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">
          Submitted shifts awaiting manager decision (descending shift order).
        </p>
        <Button type="button" variant="outline" disabled={loading} onClick={refresh}>
          {loading ? "Refreshing…" : "Refresh queue"}
        </Button>
      </div>

      {error && <RpcErrorBanner code={error.code} message={error.message} />}

      {items.length === 0 && !error ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          No submitted shifts are awaiting review.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[700px] border-collapse text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Shift</th>
                <th className="px-4 py-3">Attendant</th>
                <th className="px-4 py-3">Submitted</th>
                <th className="px-4 py-3">Total Sales</th>
                <th className="px-4 py-3">Total Collections</th>
                <th className="px-4 py-3">Discrepancy</th>
                <th className="px-4 py-3">Flag</th>
                <th className="px-4 py-3 text-right">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map(({ shift, attendant }) => (
                <tr key={shift.id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    #{shift.shift_number}
                    <div className="mt-1">
                      <ShiftStatusBadge status={shift.status} />
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {attendant ? attendant.full_name : shortUuid(shift.attendant_id)}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {formatUtcTimestamp(shift.submitted_at)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {formatMoneyInr(shift.total_sales)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {formatMoneyInr(shift.total_collections)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs font-semibold">
                    {formatMoneyInr(shift.discrepancy)}
                  </td>
                  <td className="px-4 py-3">
                    {shift.flagged !== null && (
                      <BooleanBadge
                        active={shift.flagged}
                        trueLabel="FLAGGED"
                        falseLabel="NORMAL"
                        warnOnTrue
                      />
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/manager/reviews/${shift.id}`}
                      className="font-semibold text-teal-800 hover:underline"
                    >
                      Inspect & decide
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
            {loading ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}
