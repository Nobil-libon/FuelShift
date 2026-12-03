import type { ReadingDto, ShiftStatus } from "@/types/contracts";

export type DiscrepancyKind = "PENDING" | "EXACT" | "SHORTAGE" | "EXCESS";

function parseScaledBigInt(value: string, scale: number): bigint {
  const trimmed = value.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart, fracPart = ""] = unsigned.split(".");
  const paddedFrac = fracPart.padEnd(scale, "0").slice(0, scale);
  const scaled = BigInt(`${wholePart || "0"}${paddedFrac}`);
  return negative ? -scaled : scaled;
}

function formatScaledBigInt(value: bigint, scale: number): string {
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const raw = abs.toString().padStart(scale + 1, "0");
  const whole = raw.slice(0, raw.length - scale);
  const frac = raw.slice(raw.length - scale);
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

export interface ProductBreakdownTotals {
  petrolLitres: string;
  petrolSales: string;
  dieselLitres: string;
  dieselSales: string;
  totalLitres: string;
  totalSales: string;
  recordedReadingsCount: number;
}

/** Sums persisted nozzle readings into exact Petrol/Diesel totals via integer BigInt arithmetic. */
export function summarizeReadingsByProduct(
  readings: ReadonlyArray<ReadingDto>,
): ProductBreakdownTotals {
  let petrolLitres = BigInt(0);
  let petrolSales = BigInt(0);
  let dieselLitres = BigInt(0);
  let dieselSales = BigInt(0);
  let recordedReadingsCount = 0;

  for (const reading of readings) {
    if (reading.litres !== null && reading.sales !== null) {
      recordedReadingsCount += 1;
      const litresScaled = parseScaledBigInt(reading.litres, 3);
      const salesScaled = parseScaledBigInt(reading.sales, 2);
      if (reading.product === "PETROL") {
        petrolLitres += litresScaled;
        petrolSales += salesScaled;
      } else {
        dieselLitres += litresScaled;
        dieselSales += salesScaled;
      }
    }
  }

  return {
    petrolLitres: formatScaledBigInt(petrolLitres, 3),
    petrolSales: formatScaledBigInt(petrolSales, 2),
    dieselLitres: formatScaledBigInt(dieselLitres, 3),
    dieselSales: formatScaledBigInt(dieselSales, 2),
    totalLitres: formatScaledBigInt(petrolLitres + dieselLitres, 3),
    totalSales: formatScaledBigInt(petrolSales + dieselSales, 2),
    recordedReadingsCount,
  };
}

/** Returns whole-percent bar widths (0..100) using exact integer BigInt ratios. */
export function computeChartPairPercentages(first: string, second: string, scale: number): {
  firstBarPct: number;
  secondBarPct: number;
  firstShareText: string;
  secondShareText: string;
} {
  const a = parseScaledBigInt(first, scale);
  const b = parseScaledBigInt(second, scale);
  const sum = a + b;
  const maxVal = a >= b ? a : b;

  const firstBarPct = maxVal > BigInt(0) ? parseInt(((a * BigInt(100)) / maxVal).toString(), 10) : 0;
  const secondBarPct = maxVal > BigInt(0) ? parseInt(((b * BigInt(100)) / maxVal).toString(), 10) : 0;

  if (sum <= BigInt(0)) {
    return { firstBarPct: 0, secondBarPct: 0, firstShareText: "0.0%", secondShareText: "0.0%" };
  }

  const firstTenths = (a * BigInt(1000)) / sum;
  const secondTenths = BigInt(1000) - firstTenths;
  return {
    firstBarPct,
    secondBarPct,
    firstShareText: `${formatScaledBigInt(firstTenths, 1)}%`,
    secondShareText: `${formatScaledBigInt(secondTenths, 1)}%`,
  };
}

export function getIstDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function shiftCalendarDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map((part) => parseInt(part, 10));
  const target = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = target.getUTCFullYear();
  const month = String(target.getUTCMonth() + 1).padStart(2, "0");
  const day = String(target.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatIstCalendarDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map((part) => parseInt(part, 10));
  const noonUtc = new Date(Date.UTC(y, m - 1, d, 6, 30, 0));
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(noonUtc);
}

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
