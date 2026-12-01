import type { ShiftStatus } from "@/types/contracts";

export type DiscrepancyKind = "PENDING" | "EXACT" | "SHORTAGE" | "EXCESS";

export function classifyDiscrepancy(discrepancy: string | null): DiscrepancyKind {
  if (discrepancy === null) return "PENDING";
  if (discrepancy === "0.00" || discrepancy === "-0.00") return "EXACT";
  if (discrepancy.startsWith("-")) return "SHORTAGE";
  return "EXCESS";
}

export function discrepancyLabel(kind: DiscrepancyKind, flagged: boolean | null): string {
  if (kind === "PENDING") return "Not calculated";
  if (kind === "EXACT") return "Exact reconciliation";
  const prefix = kind === "SHORTAGE" ? "Shortage" : "Excess";
  return flagged ? `${prefix} (Flagged above threshold)` : `${prefix} (Within threshold)`;
}

export function formatMoneyInr(value: string | null): string {
  return value === null ? "—" : `INR ${value}`;
}

export function formatLitres(value: string | null): string {
  return value === null ? "—" : `${value} L`;
}

export function formatUtcTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

export function shiftStatusDescription(status: ShiftStatus): string {
  switch (status) {
    case "OPEN":
      return "Draft open for closing readings and collections";
    case "RETURNED":
      return "Returned by manager for attendant correction";
    case "SUBMITTED":
      return "Submitted and awaiting manager review";
    case "APPROVED":
      return "Approved and permanently locked";
  }
}

export function shortUuid(uuid: string | null): string {
  return uuid ? uuid.slice(0, 8) : "—";
}
