import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  callGetDashboard,
  callGetManagerDailySummary,
  callGetShiftHistory,
} from "@/lib/rpc/station-reads";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { BooleanBadge, ShiftStatusBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import { DailySummarySection } from "@/features/dashboard/components/daily-summary-section";
import {
  formatMoneyInr,
  formatUtcTimestamp,
  getIstDateString,
} from "@/lib/shifts/presentation";

export const dynamic = "force-dynamic";

export default async function ManagerDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const profile = await requireRole("MANAGER");
  const params = await searchParams;
  const requestedDate = typeof params.date === "string" && params.date.trim() ? params.date.trim() : null;
  const todayIstDate = getIstDateString();
  const supabase = await createClient();

  const [dashRes, historyRes, dailyRes] = await Promise.all([
    callGetDashboard(supabase),
    callGetShiftHistory(supabase, { limit: 5 }),
    callGetManagerDailySummary(supabase, { date: requestedDate }),
  ]);

  if (!dashRes.ok) {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Manager</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            Station Operations — {profile.full_name}
          </h1>
        </header>
        <RpcErrorBanner code={dashRes.code} message={dashRes.message} />
      </div>
    );
  }

  if (dashRes.data.role !== "MANAGER") {
    return (
      <RpcErrorBanner
        code="FORBIDDEN"
        message="Dashboard payload role mismatch; access denied."
      />
    );
  }

  const { current_shift: currentShift, pending_count, active_nozzle_count, settings } =
    dashRes.data;
  const stationFree = currentShift === null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Manager</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">
            Station Operations — {profile.full_name}
          </h1>
        </div>
        <BooleanBadge
          active={stationFree}
          trueLabel="STATION FREE (NO UNRESOLVED SHIFT)"
          falseLabel="UNRESOLVED SHIFT ACTIVE"
        />
      </header>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Pending Reviews
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{pending_count}</p>
          <Link href="/manager/reviews" className="mt-2 inline-block text-xs font-semibold text-teal-800 hover:underline">
            Open review queue →
          </Link>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Active Nozzles
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{active_nozzle_count}</p>
          <Link href="/manager/config" className="mt-2 inline-block text-xs font-semibold text-teal-800 hover:underline">
            Manage nozzles →
          </Link>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Discrepancy Threshold
          </p>
          <p className="mt-2 font-mono text-lg font-bold text-slate-900">
            INR {settings.discrepancy_threshold}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Updated {formatUtcTimestamp(settings.updated_at)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Current Shift
          </p>
          <p className="mt-2 text-lg font-bold text-slate-900">
            {currentShift ? `#${currentShift.shift_number}` : "None"}
          </p>
          {currentShift && (
            <div className="mt-2">
              <ShiftStatusBadge status={currentShift.status} />
            </div>
          )}
        </div>
      </section>

      {currentShift && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Current Unresolved Shift #{currentShift.shift_number}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Opened {formatUtcTimestamp(currentShift.opened_at)}
                {currentShift.submitted_at
                  ? ` · Submitted ${formatUtcTimestamp(currentShift.submitted_at)}`
                  : ""}
              </p>
            </div>
            <Button asChild>
              <Link href={`/manager/reviews/${currentShift.id}`}>
                {currentShift.status === "SUBMITTED" ? "Review submission" : "Inspect shift"}
              </Link>
            </Button>
          </div>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <dt className="text-xs text-slate-600">Total sales</dt>
              <dd className="mt-1 font-mono font-semibold">
                {formatMoneyInr(currentShift.total_sales)}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <dt className="text-xs text-slate-600">Total collections</dt>
              <dd className="mt-1 font-mono font-semibold">
                {formatMoneyInr(currentShift.total_collections)}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <dt className="text-xs text-slate-600">Discrepancy</dt>
              <dd className="mt-1 font-mono font-semibold">
                {formatMoneyInr(currentShift.discrepancy)}
              </dd>
            </div>
          </dl>
        </section>
      )}

      <DailySummarySection
        initialSummary={dailyRes.ok ? dailyRes.data : null}
        initialError={dailyRes.ok ? null : { code: dailyRes.code, message: dailyRes.message }}
        initialRequestedDate={requestedDate ?? todayIstDate}
        todayIstDate={todayIstDate}
      />

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-slate-900">Recent Station Shifts</h2>
          <Link href="/manager/history" className="text-sm font-semibold text-teal-800 hover:underline">
            View all history
          </Link>
        </div>

        {!historyRes.ok ? (
          <div className="mt-4">
            <RpcErrorBanner code={historyRes.code} message={historyRes.message} />
          </div>
        ) : historyRes.data.items.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No shifts recorded on the station yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">Shift</th>
                  <th className="px-3 py-2.5">Opened</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Sales</th>
                  <th className="px-3 py-2.5">Collections</th>
                  <th className="px-3 py-2.5">Discrepancy</th>
                  <th className="px-3 py-2.5 text-right">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {historyRes.data.items.map((s) => (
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
                      {formatMoneyInr(s.total_collections)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">
                      {formatMoneyInr(s.discrepancy)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Link
                        href={`/manager/reviews/${s.id}`}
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
      </section>
    </div>
  );
}
