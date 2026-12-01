"use client";

import * as React from "react";
import { fetchShiftAuditAction } from "@/features/shifts/actions";
import { AuditTimeline } from "@/components/shifts/audit-timeline";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { Button } from "@/components/ui/button";
import type { AuditDto } from "@/types/contracts";

export function AuditExplorer({
  initialItems,
  initialNextCursor,
  initialError,
}: {
  initialItems: ReadonlyArray<AuditDto>;
  initialNextCursor: string | null;
  initialError?: { code: string; message: string } | null;
}) {
  const [items, setItems] = React.useState<ReadonlyArray<AuditDto>>(initialItems);
  const [nextCursor, setNextCursor] = React.useState<string | null>(initialNextCursor);
  const [shiftIdFilter, setShiftIdFilter] = React.useState("");
  const [activeShiftId, setActiveShiftId] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<{ code: string; message: string } | null>(
    initialError ?? null,
  );

  async function applyFilter(targetShiftId: string | null) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchShiftAuditAction(targetShiftId, null, 20);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setActiveShiftId(targetShiftId);
      setItems(res.data.items);
      setNextCursor(res.data.next_cursor);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to load audit log." });
    } finally {
      setLoading(false);
    }
  }

  async function loadMore() {
    if (!nextCursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchShiftAuditAction(activeShiftId, nextCursor, 20);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setItems((prev) => [...prev, ...res.data.items]);
      setNextCursor(res.data.next_cursor);
    } catch {
      setError({ code: "INTERNAL", message: "Unable to load older audit events." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = shiftIdFilter.trim();
          applyFilter(trimmed.length > 0 ? trimmed : null);
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <div className="w-full max-w-sm">
          <label htmlFor="audit-shift-filter">Filter by Shift UUID (optional)</label>
          <input
            id="audit-shift-filter"
            type="text"
            value={shiftIdFilter}
            onChange={(e) => setShiftIdFilter(e.target.value)}
            placeholder="All station events (APP & ADMIN)"
            disabled={loading}
            className="font-mono text-xs"
          />
        </div>
        <Button type="submit" disabled={loading}>
          Apply filter
        </Button>
        {activeShiftId && (
          <Button
            type="button"
            variant="outline"
            disabled={loading}
            onClick={() => {
              setShiftIdFilter("");
              applyFilter(null);
            }}
          >
            Show all
          </Button>
        )}
      </form>

      {error && <RpcErrorBanner code={error.code} message={error.message} />}

      <AuditTimeline
        items={items}
        nextCursor={nextCursor}
        loadingMore={loading}
        onLoadMore={loadMore}
      />
    </div>
  );
}
