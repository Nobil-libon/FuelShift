import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { callGetShiftHistory } from "@/lib/rpc/station-reads";
import { ShiftHistoryBrowser } from "@/features/shifts/components/shift-history-browser";

export const dynamic = "force-dynamic";

export default async function AttendantHistoryPage() {
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  const res = await callGetShiftHistory(supabase, { limit: 20 });

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Attendant</p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">My Shift History</h1>
      </header>
      <ShiftHistoryBrowser
        initialItems={res.ok ? res.data.items : []}
        initialNextCursor={res.ok ? res.data.next_cursor : null}
        initialError={res.ok ? null : { code: res.code, message: res.message }}
        detailBasePath="/attendant/history"
      />
    </div>
  );
}
