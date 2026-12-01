import { requireRole } from "@/lib/auth/session";
export default async function AttendantLayout({ children }: { children: React.ReactNode }) {
  await requireRole("ATTENDANT");
  return <section aria-label="Attendant workspace">{children}</section>;
}
