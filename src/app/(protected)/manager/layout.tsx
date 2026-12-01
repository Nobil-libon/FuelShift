import { requireRole } from "@/lib/auth/session";
import { WorkspaceNav } from "@/components/shifts/workspace-nav";

export default async function ManagerLayout({ children }: { children: React.ReactNode }) {
  await requireRole("MANAGER");
  return (
    <section aria-label="Manager workspace">
      <WorkspaceNav role="MANAGER" />
      {children}
    </section>
  );
}
