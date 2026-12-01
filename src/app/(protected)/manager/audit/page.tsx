import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { callGetShiftAudit } from "@/lib/rpc/shift-review";
import { AuditExplorer } from "@/features/shifts/components/audit-explorer";

export const dynamic = "force-dynamic";

export default async function ManagerAuditPage() {
  await requireRole("MANAGER");
  const supabase = await createClient();
  const res = await callGetShiftAudit(supabase, { shiftId: null, limit: 20 });

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Manager</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">Station Audit Trail</h1>
      </header>
      <AuditExplorer
        initialItems={res.ok ? res.data.items : []}
        initialNextCursor={res.ok ? res.data.next_cursor : null}
        initialError={res.ok ? null : { code: res.code, message: res.message }}
      />
    </div>
  );
}
