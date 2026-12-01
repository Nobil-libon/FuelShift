import { requireRole } from "@/lib/auth/session";
export default async function AttendantHome() {
  await requireRole("ATTENDANT");
  return <><p className="text-sm font-semibold text-teal-800">ATTENDANT</p><h1 className="mt-2 text-3xl font-semibold">Your workspace</h1><p className="mt-5 text-slate-600">Shift tools are not available yet.</p></>;
}
