import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { callGetDashboard } from "@/lib/rpc/station-reads";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { BooleanBadge, ShiftStatusBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import {
  formatMoneyInr,
  formatUtcTimestamp,
  shiftStatusDescription,
} from "@/lib/shifts/presentation";

export const dynamic = "force-dynamic";

export default async function AttendantDashboardPage() {
  const profile = await requireRole("ATTENDANT");
  const supabase = await createClient();
  const dashRes = await callGetDashboard(supabase);

  if (!dashRes.ok) {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Attendant</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            Welcome, {profile.full_name}
          </h1>
        </header>
        <RpcErrorBanner code={dashRes.code} message={dashRes.message} />
      </div>
    );
  }

  if (dashRes.data.role !== "ATTENDANT") {
    return (
      <RpcErrorBanner
        code="FORBIDDEN"
        message="Dashboard payload role mismatch; access denied."
      />
    );
  }

  const { current_shift: currentShift, recent, available } = dashRes.data;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Attendant</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            Welcome, {profile.full_name}
          </h1>
        </div>
        <BooleanBadge
          active={available}
          trueLabel="STATION AVAILABLE FOR NEW SHIFT"
          falseLabel="STATION UNAVAILABLE TO OPEN"
        />
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Current Shift Status</h2>
        {currentShift ? (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xl font-bold text-slate-900">
                  Shift #{currentShift.shift_number}
                </span>
                <ShiftStatusBadge status={currentShift.status} />
                <span className="text-xs text-slate-500">v{currentShift.version}</span>
              </div>
              <Button asChild>
                <Link href="/attendant/shift">
                  {currentShift.status === "OPEN" || currentShift.status === "RETURNED"
                    ? "Continue draft & reconciliation"
                    : "View submitted shift"}
                </Link>
              </Button>
            </div>

            <p className="text-sm text-slate-600">{shiftStatusDescription(currentShift.status)}</p>

            {currentShift.status === "RETURNED" && currentShift.review_remark && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                <p className="font-semibold">Return remark from manager:</p>
                <p className="mt-1">{currentShift.review_remark}</p>
              </div>
            )}

            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <dt className="text-xs text-slate-600">Opened</dt>
                <dd className="mt-1 font-medium text-slate-900">
                  {formatUtcTimestamp(currentShift.opened_at)}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <dt className="text-xs text-slate-600">Total sales (saved)</dt>
                <dd className="mt-1 font-mono font-semibold text-slate-900">
                  {formatMoneyInr(currentShift.total_sales)}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <dt className="text-xs text-slate-600">Discrepancy (saved)</dt>
                <dd className="mt-1 font-mono font-semibold text-slate-900">
                  {formatMoneyInr(currentShift.discrepancy)}
                </dd>
              </div>
            </dl>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-slate-600">
              {available
                ? "No shift is currently open on the station. You can open a new shift now."
                : "No shift belongs to you right now, and the station is currently occupied or not configured for opening."}
            </p>
            {available && (
              <Button asChild>
                <Link href="/attendant/open">Open shift</Link>
              </Button>
            )}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-slate-900">Recent Own Shifts</h2>
          <Link href="/attendant/history" className="text-sm font-semibold text-teal-800 hover:underline">
            View full history
          </Link>
        </div>
        {recent.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No shift history recorded under your account yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[580px] border-collapse text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">Shift</th>
                  <th className="px-3 py-2.5">Opened</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Sales</th>
                  <th className="px-3 py-2.5">Discrepancy</th>
                  <th className="px-3 py-2.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {recent.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2.5 font-semibold">#{s.shift_number}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">
                      {formatUtcTimestamp(s.opened_at)}
                    </td>
                    <td className="px-3 py-2.5">
                      <ShiftStatusBadge status={s.status} />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">
                      {formatMoneyInr(s.total_sales)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">
                      {formatMoneyInr(s.discrepancy)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Link
                        href={`/attendant/history/${s.id}`}
                        className="font-semibold text-teal-800 hover:underline"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
