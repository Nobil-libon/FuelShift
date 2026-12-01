"use client";

import { formatUtcTimestamp, shortUuid } from "@/lib/shifts/presentation";
import type { AuditDto } from "@/types/contracts";
import { Button } from "@/components/ui/button";

export function AuditTimeline({
  items,
  nextCursor,
  loadingMore = false,
  onLoadMore,
}: {
  items: ReadonlyArray<AuditDto>;
  nextCursor: string | null;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}) {
  if (items.length === 0) {
    return (
      <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        No audit events recorded for this view.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <ol className="space-y-3" aria-label="Audit history">
        {items.map((event) => (
          <li
            key={event.id}
            className="rounded-xl border border-slate-200 bg-white p-4 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900">{event.action}</span>
                <span
                  className={`rounded px-2 py-0.5 text-xs font-semibold ${
                    event.actor_kind === "ADMIN"
                      ? "bg-purple-50 text-purple-900"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {event.actor_kind}
                </span>
                <span className="text-xs text-slate-500">
                  {event.entity_type} #{event.entity_id.slice(0, 8)}
                </span>
              </div>
              <time className="text-xs text-slate-500" dateTime={event.created_at}>
                {formatUtcTimestamp(event.created_at)}
              </time>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>Event #{event.id}</span>
              <span>
                Actor:{" "}
                {event.actor_kind === "ADMIN"
                  ? event.operator_ref ?? "Operator"
                  : shortUuid(event.actor_id)}
              </span>
              {event.shift_id && <span>Shift: {shortUuid(event.shift_id)}</span>}
            </div>
            {event.remark && (
              <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-800">
                Remark: {event.remark}
              </p>
            )}
          </li>
        ))}
      </ol>
      {nextCursor && onLoadMore && (
        <div>
          <Button type="button" variant="outline" onClick={onLoadMore} disabled={loadingMore}>
            {loadingMore ? "Loading…" : "Load older events"}
          </Button>
        </div>
      )}
    </div>
  );
}
