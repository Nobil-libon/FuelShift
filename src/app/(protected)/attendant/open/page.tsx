import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { callGetStationAvailability } from "@/lib/rpc/shift-opening";
import { loadAllAttendantNozzles } from "@/lib/rpc/station-reads";
import { OpenShiftPanel } from "@/features/shifts/components/open-shift-panel";

export const dynamic = "force-dynamic";

export default async function OpenShiftPage() {
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  const [availRes, nozzlesRes] = await Promise.all([
    callGetStationAvailability(supabase),
    loadAllAttendantNozzles(supabase),
  ]);

  const error = !availRes.ok
    ? { code: availRes.code, message: availRes.message }
    : !nozzlesRes.ok
      ? { code: nozzlesRes.code, message: nozzlesRes.message }
      : null;

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Attendant</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">Open Shift</h1>
      </header>
      <OpenShiftPanel
        available={availRes.ok ? availRes.data.available : false}
        nozzles={nozzlesRes.ok ? nozzlesRes.data : []}
        availabilityError={error}
      />
    </div>
  );
}
