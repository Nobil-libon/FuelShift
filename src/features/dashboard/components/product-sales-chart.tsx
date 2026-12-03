"use client";

import * as React from "react";
import type { DailyApprovedTotalsDto } from "@/types/contracts";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { Button } from "@/components/ui/button";
import { computeChartPairPercentages, formatIstCalendarDate } from "@/lib/shifts/presentation";

type ChartMetric = "sales" | "litres";

export function ProductSalesChart({
  approvedTotals,
  selectedDate,
  approvedCount,
  unapprovedCount,
  loading,
  error,
}: {
  approvedTotals: DailyApprovedTotalsDto | null;
  selectedDate: string;
  approvedCount: number;
  unapprovedCount: number;
  loading: boolean;
  error: { code: string; message: string } | null;
}) {
  const [metric, setMetric] = React.useState<ChartMetric>("sales");
  const [hoveredProduct, setHoveredProduct] = React.useState<"PETROL" | "DIESEL" | null>(null);

  const salesShare = approvedTotals
    ? computeChartPairPercentages(approvedTotals.petrol_sales, approvedTotals.diesel_sales, 2)
    : { firstBarPct: 0, secondBarPct: 0, firstShareText: "0.0%", secondShareText: "0.0%" };
  const litresShare = approvedTotals
    ? computeChartPairPercentages(approvedTotals.petrol_litres, approvedTotals.diesel_litres, 3)
    : { firstBarPct: 0, secondBarPct: 0, firstShareText: "0.0%", secondShareText: "0.0%" };

  const activeShare = metric === "sales" ? salesShare : litresShare;
  const hasApprovedActivity =
    approvedTotals !== null &&
    (approvedTotals.total_sales !== "0.00" || approvedTotals.total_litres !== "0.000");

  const rows = approvedTotals
    ? [
        {
          key: "PETROL" as const,
          label: "Petrol",
          color: "#0f766e",
          swatchClass: "bg-teal-700",
          badgeClass: "bg-teal-50 text-teal-900 border-teal-200",
          barPct: activeShare.firstBarPct,
          shareText: activeShare.firstShareText,
          salesText: `INR ${approvedTotals.petrol_sales}`,
          litresText: `${approvedTotals.petrol_litres} L`,
          metricDisplay:
            metric === "sales"
              ? `INR ${approvedTotals.petrol_sales}`
              : `${approvedTotals.petrol_litres} L`,
        },
        {
          key: "DIESEL" as const,
          label: "Diesel",
          color: "#d97706",
          swatchClass: "bg-amber-600",
          badgeClass: "bg-amber-50 text-amber-900 border-amber-200",
          barPct: activeShare.secondBarPct,
          shareText: activeShare.secondShareText,
          salesText: `INR ${approvedTotals.diesel_sales}`,
          litresText: `${approvedTotals.diesel_litres} L`,
          metricDisplay:
            metric === "sales"
              ? `INR ${approvedTotals.diesel_sales}`
              : `${approvedTotals.diesel_litres} L`,
        },
      ]
    : [];

  const hoveredItem = hoveredProduct ? rows.find((r) => r.key === hoveredProduct) ?? null : null;

  return (
    <section
      aria-labelledby="product-sales-chart-heading"
      className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="product-sales-chart-heading" className="text-base font-semibold text-slate-900">
            Sales by Product ({formatIstCalendarDate(selectedDate)})
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Approved fuel sales only ({approvedCount} approved shift{approvedCount === 1 ? "" : "s"}
            {unapprovedCount > 0 ? ` · ${unapprovedCount} unapproved excluded` : ""})
          </p>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Chart metric view">
          <Button
            type="button"
            variant={metric === "sales" ? "default" : "outline"}
            onClick={() => setMetric("sales")}
            aria-pressed={metric === "sales"}
          >
            Sales (INR)
          </Button>
          <Button
            type="button"
            variant={metric === "litres" ? "default" : "outline"}
            onClick={() => setMetric("litres")}
            aria-pressed={metric === "litres"}
          >
            Volume (Litres)
          </Button>
        </div>
      </div>

      {error ? (
        <div className="mt-4">
          <RpcErrorBanner code={error.code} message={error.message} />
        </div>
      ) : loading ? (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 h-48 animate-pulse rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-sm text-slate-500">Loading product breakdown…</p>
        </div>
      ) : !approvedTotals || !hasApprovedActivity ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
          <p className="text-sm font-medium text-slate-800">
            No approved Petrol or Diesel sales recorded on {selectedDate} (IST).
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {unapprovedCount > 0
              ? `${unapprovedCount} shift(s) on this date remain open, returned, or awaiting approval and are excluded from chart totals.`
              : "Select another calendar date or approve a shift to view product sales."}
          </p>
        </div>
      ) : (
        <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-700">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block size-3 rounded-sm bg-teal-700" />
                  Petrol
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block size-3 rounded-sm bg-amber-600" />
                  Diesel
                </span>
              </div>
              <span className="text-xs text-slate-500">
                Tap or hover bars for exact values
              </span>
            </div>

            <div className="relative rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
              <svg
                viewBox="0 0 500 170"
                role="group"
                aria-label={`Product ${metric === "sales" ? "sales in INR" : "volume in litres"} comparison for ${selectedDate}: Petrol ${rows[0].metricDisplay} (${rows[0].shareText}), Diesel ${rows[1].metricDisplay} (${rows[1].shareText})`}
                className="h-auto w-full select-none"
              >
                {/* Vertical percentage scale lines relative to leading product */}
                {[0, 25, 50, 75, 100].map((tick) => {
                  const x = 90 + (tick / 100) * 320;
                  return (
                    <g key={tick}>
                      <line
                        x1={x}
                        y1={16}
                        x2={x}
                        y2={132}
                        stroke="#cbd5e1"
                        strokeDasharray={tick === 0 ? undefined : "3 3"}
                        strokeWidth={1}
                      />
                      <text
                        x={x}
                        y={150}
                        textAnchor="middle"
                        fill="#64748b"
                        fontSize="10"
                      >
                        {tick}%
                      </text>
                    </g>
                  );
                })}

                {rows.map((row, idx) => {
                  const y = idx === 0 ? 28 : 82;
                  const barWidth = Math.max(row.barPct > 0 ? 4 : 0, (row.barPct / 100) * 320);
                  const isActive = hoveredProduct === row.key;
                  return (
                    <g
                      key={row.key}
                      tabIndex={0}
                      role="button"
                      aria-label={`${row.label}: ${row.salesText}, ${row.litresText} (${row.shareText})`}
                      onMouseEnter={() => setHoveredProduct(row.key)}
                      onMouseLeave={() => setHoveredProduct(null)}
                      onFocus={() => setHoveredProduct(row.key)}
                      onBlur={() => setHoveredProduct(null)}
                      onClick={() => setHoveredProduct(row.key)}
                      className="cursor-pointer outline-none"
                    >
                      <text
                        x={80}
                        y={y + 21}
                        textAnchor="end"
                        fill="#0f172a"
                        fontSize="13"
                        fontWeight="600"
                      >
                        {row.label}
                      </text>
                      <rect
                        x={90}
                        y={y}
                        width={320}
                        height={32}
                        rx={6}
                        fill="#e2e8f0"
                      />
                      <rect
                        x={90}
                        y={y}
                        width={barWidth}
                        height={32}
                        rx={6}
                        fill={row.color}
                        opacity={hoveredProduct && !isActive ? 0.65 : 1}
                        stroke={isActive ? "#0f172a" : "none"}
                        strokeWidth={isActive ? 1.5 : 0}
                      />
                      <text
                        x={420}
                        y={y + 20}
                        fill="#0f172a"
                        fontSize="12"
                        fontWeight="700"
                      >
                        {row.shareText}
                      </text>
                    </g>
                  );
                })}
              </svg>

              <div
                aria-live="polite"
                className="mt-2 min-h-10 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
              >
                {hoveredItem ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {hoveredItem.label} Breakdown ({hoveredItem.shareText} of{" "}
                      {metric === "sales" ? "revenue" : "volume"})
                    </span>
                    <span className="font-mono font-semibold text-slate-900">
                      {hoveredItem.salesText} · {hoveredItem.litresText}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                    <span>Showing {metric === "sales" ? "revenue (INR)" : "volume (Litres)"} share</span>
                    <span className="font-mono">
                      Combined: INR {approvedTotals.total_sales} · {approvedTotals.total_litres} L
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-3 min-w-0">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Actual Product Totals (Approved)
            </h4>
            {rows.map((row) => (
              <div
                key={row.key}
                className={`rounded-xl border p-3.5 ${row.badgeClass}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className={`size-2.5 rounded-full ${row.swatchClass}`} />
                    <span className="font-semibold">{row.label}</span>
                  </div>
                  <span className="font-mono text-xs font-bold">{row.shareText}</span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <dt className="opacity-80">Sales</dt>
                    <dd className="font-mono text-sm font-bold">{row.salesText}</dd>
                  </div>
                  <div>
                    <dt className="opacity-80">Volume</dt>
                    <dd className="font-mono text-sm font-bold">{row.litresText}</dd>
                  </div>
                </dl>
              </div>
            ))}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div className="flex items-center justify-between font-semibold text-slate-900">
                <span>Combined Approved Totals</span>
                <span className="font-mono">INR {approvedTotals.total_sales}</span>
              </div>
              <p className="mt-1 font-mono text-slate-700">
                {approvedTotals.total_litres} L total dispensed
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
