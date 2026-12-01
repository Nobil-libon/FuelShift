import {
  classifyDiscrepancy,
  discrepancyLabel,
  formatLitres,
  formatMoneyInr,
} from "@/lib/shifts/presentation";
import type { CollectionsDto, ReadingDto } from "@/types/contracts";
import { BooleanBadge } from "./status-badge";

export function ShiftFinancialSummary({
  readings,
  collections,
  totalSales,
  totalCollections,
  discrepancy,
  threshold,
  flagged,
  totalLitres,
}: {
  readings: ReadonlyArray<ReadingDto>;
  collections: CollectionsDto | null;
  totalSales: string | null;
  totalCollections: string | null;
  discrepancy: string | null;
  threshold: string;
  flagged: boolean | null;
  totalLitres?: string | null;
}) {
  const kind = classifyDiscrepancy(discrepancy);

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[600px] border-collapse text-left text-sm">
          <caption className="sr-only">Snapshotted nozzle readings and sales</caption>
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-4 py-3">Nozzle</th>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Opening (L)</th>
              <th className="px-4 py-3">Closing (L)</th>
              <th className="px-4 py-3">Sold (L)</th>
              <th className="px-4 py-3">Price</th>
              <th className="px-4 py-3">Sales</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {readings.map((r) => (
              <tr key={r.nozzle_id}>
                <td className="px-4 py-3 font-semibold text-slate-900">{r.code}</td>
                <td className="px-4 py-3 text-slate-700">{r.product}</td>
                <td className="px-4 py-3 font-mono text-xs">{r.opening}</td>
                <td className="px-4 py-3 font-mono text-xs">{r.closing ?? "—"}</td>
                <td className="px-4 py-3 font-mono text-xs">{r.litres ?? "—"}</td>
                <td className="px-4 py-3 font-mono text-xs">INR {r.price}</td>
                <td className="px-4 py-3 font-mono text-xs font-semibold">
                  {formatMoneyInr(r.sales)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-600">
            Collections
          </h3>
          {collections ? (
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-600">Cash</dt>
                <dd className="font-mono font-medium">INR {collections.cash}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">UPI</dt>
                <dd className="font-mono font-medium">INR {collections.upi}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Card</dt>
                <dd className="font-mono font-medium">INR {collections.card}</dd>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold">
                <dt>Total collections</dt>
                <dd className="font-mono">INR {collections.total}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-3 text-sm text-slate-500">No collection channels recorded yet.</p>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-600">
              Reconciliation
            </h3>
            {flagged !== null && (
              <BooleanBadge
                active={flagged}
                trueLabel="FLAGGED"
                falseLabel="WITHIN THRESHOLD"
                warnOnTrue
              />
            )}
          </div>
          <dl className="mt-3 space-y-2 text-sm">
            {totalLitres !== undefined && (
              <div className="flex justify-between">
                <dt className="text-slate-600">Total litres sold</dt>
                <dd className="font-mono font-medium">{formatLitres(totalLitres)}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-slate-600">Total sales</dt>
              <dd className="font-mono font-medium">{formatMoneyInr(totalSales)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Total collections</dt>
              <dd className="font-mono font-medium">{formatMoneyInr(totalCollections)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Threshold snapshot</dt>
              <dd className="font-mono font-medium">INR {threshold}</dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold">
              <dt>Discrepancy</dt>
              <dd className="font-mono">{formatMoneyInr(discrepancy)}</dd>
            </div>
            <div className="flex justify-between text-xs text-slate-600">
              <dt>Outcome</dt>
              <dd className="font-medium text-slate-800">{discrepancyLabel(kind, flagged)}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
