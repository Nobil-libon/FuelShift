import type { ShiftStatus } from "@/types/contracts";

const STATUS_STYLES: Record<ShiftStatus, string> = {
  OPEN: "bg-sky-50 text-sky-900 border-sky-200",
  RETURNED: "bg-amber-50 text-amber-900 border-amber-300",
  SUBMITTED: "bg-indigo-50 text-indigo-900 border-indigo-200",
  APPROVED: "bg-emerald-50 text-emerald-900 border-emerald-200",
};

export function ShiftStatusBadge({ status }: { status: ShiftStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

export function BooleanBadge({
  active,
  trueLabel,
  falseLabel,
  warnOnTrue = false,
}: {
  active: boolean;
  trueLabel: string;
  falseLabel: string;
  warnOnTrue?: boolean;
}) {
  const cls = active
    ? warnOnTrue
      ? "bg-red-50 text-red-900 border-red-200"
      : "bg-emerald-50 text-emerald-900 border-emerald-200"
    : "bg-slate-100 text-slate-700 border-slate-200";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cls}`}>
      {active ? trueLabel : falseLabel}
    </span>
  );
}
