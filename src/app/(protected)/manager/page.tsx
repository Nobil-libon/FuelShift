import { requireRole } from "@/lib/auth/session";
export default async function ManagerHome() {
  await requireRole("MANAGER");
  return <><p className="text-sm font-semibold text-teal-800">MANAGER</p><h1 className="mt-2 text-3xl font-semibold">Station workspace</h1><p className="mt-5 text-slate-600">Station setup and review tools are not available yet.</p></>;
}
