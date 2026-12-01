"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/auth/profile";

interface NavItem {
  href: string;
  label: string;
  exact?: boolean;
}

const ATTENDANT_NAV: NavItem[] = [
  { href: "/attendant", label: "Dashboard", exact: true },
  { href: "/attendant/open", label: "Open Shift" },
  { href: "/attendant/shift", label: "Current Shift" },
  { href: "/attendant/history", label: "History" },
];

const MANAGER_NAV: NavItem[] = [
  { href: "/manager", label: "Dashboard", exact: true },
  { href: "/manager/reviews", label: "Review Queue" },
  { href: "/manager/config", label: "Configuration" },
  { href: "/manager/history", label: "Shift History" },
  { href: "/manager/audit", label: "Audit Log" },
];

export function WorkspaceNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const items = role === "MANAGER" ? MANAGER_NAV : ATTENDANT_NAV;

  return (
    <nav aria-label={`${role.toLowerCase()} navigation`} className="mb-6 border-b border-slate-200">
      <ul className="-mb-px flex flex-wrap gap-2">
        {items.map((item) => {
          const isActive = item.exact
            ? pathname === item.href
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex min-h-11 items-center border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800 ${
                  isActive
                    ? "border-teal-800 text-teal-900"
                    : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
                }`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
