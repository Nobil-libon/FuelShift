import { requireRole } from "@/lib/auth/session";
import { WorkspaceNav } from "@/components/shifts/workspace-nav";

export default async function AttendantLayout({ children }: { children: React.ReactNode }) {
  await requireRole("ATTENDANT");
  return (
    <section aria-label="Attendant workspace">
      <WorkspaceNav role="ATTENDANT" />
      {children}
    </section>
  );
}
