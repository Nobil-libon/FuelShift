import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { callGetCurrentShift } from "@/lib/rpc/shift-opening";
import { callGetShiftAudit } from "@/lib/rpc/shift-review";
import { ShiftDraftWorkspace } from "@/features/shifts/components/shift-draft-workspace";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function AttendantCurrentShiftPage() {
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  const currentRes = await callGetCurrentShift(supabase);

  if (!currentRes.ok) {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Attendant</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Current Shift</h1>
        </header>
        <RpcErrorBanner code={currentRes.code} message={currentRes.message} />
      </div>
    );
  }

  const currentShift = currentRes.data.shift;
  if (!currentShift) {
    return (
      <div className="space-y-6">
        <header>
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Attendant</p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">Current Shift</h1>
        </header>
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">No active shift assigned</h2>
          <p className="mt-2 text-sm text-slate-600">
            You do not currently have an open, returned, or submitted shift on the station.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button asChild>
              <Link href="/attendant/open">Check station availability</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/attendant/history">View shift history</Link>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  const auditRes = await callGetShiftAudit(supabase, { shiftId: currentShift.shift.id, limit: 20 });

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Attendant</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">
          Current Shift Workspace
        </h1>
      </header>
      <ShiftDraftWorkspace
        initialDetail={currentShift}
        initialAudit={auditRes.ok ? auditRes.data.items : []}
      />
    </div>
  );
}
