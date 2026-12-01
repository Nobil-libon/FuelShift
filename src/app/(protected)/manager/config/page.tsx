import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { callGetDashboard, loadAllManagerNozzles } from "@/lib/rpc/station-reads";
import { StationConfigPanel } from "@/features/config/components/station-config-panel";

export const dynamic = "force-dynamic";

export default async function ManagerConfigPage() {
  await requireRole("MANAGER");
  const supabase = await createClient();

  const [dashRes, nozzlesRes] = await Promise.all([
    callGetDashboard(supabase),
    loadAllManagerNozzles(supabase),
  ]);

  const settings =
    dashRes.ok && dashRes.data.role === "MANAGER" ? dashRes.data.settings : null;
  const error = !dashRes.ok
    ? { code: dashRes.code, message: dashRes.message }
    : !nozzlesRes.ok
      ? { code: nozzlesRes.code, message: nozzlesRes.message }
      : null;

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Manager</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">Station Configuration</h1>
      </header>
      <StationConfigPanel
        initialSettings={settings}
        initialNozzles={nozzlesRes.ok ? nozzlesRes.data : []}
        initialError={error}
      />
    </div>
  );
}
