import { z } from "zod";
import { roleSchema } from "../lib/auth/profile";

export const productSchema = z.enum(["PETROL", "DIESEL"]);
export type Product = z.infer<typeof productSchema>;

export const shiftStatusSchema = z.enum(["OPEN", "SUBMITTED", "RETURNED", "APPROVED"]);
export type ShiftStatus = z.infer<typeof shiftStatusSchema>;

export const litreStringSchema = z.string().regex(/^[0-9]{1,9}\.[0-9]{3}$/);
export const totalLitreStringSchema = z.string().regex(/^[0-9]{1,13}\.[0-9]{3}$/);
export const dailyLitreStringSchema = z.string().regex(/^[0-9]{1,18}\.[0-9]{3}$/);
export const dailyDateStringSchema = z
  .string()
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, "Date must use YYYY-MM-DD format")
  .refine((value) => {
    const [yearStr, monthStr, dayStr] = value.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);
    const check = new Date(Date.UTC(year, month - 1, day));
    return (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() + 1 === month &&
      check.getUTCDate() === day
    );
  }, "Valid calendar date (YYYY-MM-DD) is required");
export const metreInputStringSchema = z.string().regex(/^[0-9]{1,9}(\.[0-9]{1,3})?$/);
export const moneyInputStringSchema = z.string().regex(/^[0-9]{1,12}(\.[0-9]{1,2})?$/);
export const positivePriceStringSchema = z
  .string()
  .regex(/^[0-9]{1,4}\.[0-9]{2}$/)
  .refine((value) => value !== "0.00", "Price must be positive");
export const nonNegativeMoneyStringSchema = z.string().regex(/^[0-9]{1,18}\.[0-9]{2}$/);
export const signedMoneyStringSchema = z.string().regex(/^-?[0-9]{1,18}\.[0-9]{2}$/);
export const bigIdStringSchema = z.string().regex(/^[1-9][0-9]*$/);
export const positiveBigIdCursorSchema = bigIdStringSchema.refine((value) => {
  const num = BigInt(value);
  return num >= BigInt(1) && num <= BigInt("9223372036854775807");
}, "Cursor exceeds signed 64-bit positive range");
export const pageLimitSchema = z.number().int().min(1).max(50);
export const reviewRemarkSchema = z.string().trim().min(1).max(500);
export const isoUtcStringSchema = z.string().min(1);
export const nonNilUuidSchema = z
  .uuid()
  .refine((value) => value !== "00000000-0000-0000-0000-000000000000", "Nil UUID is rejected");

export const readingInputSchema = z
  .object({
    nozzle_id: z.uuid(),
    closing: metreInputStringSchema,
  })
  .strict();
export type ReadingInputDto = z.infer<typeof readingInputSchema>;

export const draftReadingsArraySchema = z
  .array(readingInputSchema)
  .min(1)
  .max(100)
  .refine((items) => {
    const seen = new Set(items.map((item) => item.nozzle_id.toLowerCase()));
    return seen.size === items.length;
  }, "Duplicate nozzle_id is not allowed");

export const collectionsInputSchema = z
  .object({
    cash: moneyInputStringSchema,
    upi: moneyInputStringSchema,
    card: moneyInputStringSchema,
  })
  .strict();
export type CollectionsInputDto = z.infer<typeof collectionsInputSchema>;

export const readingSchema = z.object({
  nozzle_id: z.uuid(),
  code: z.string().regex(/^[A-Z0-9_-]{1,24}$/),
  product: productSchema,
  opening: litreStringSchema,
  closing: litreStringSchema.nullable(),
  price: positivePriceStringSchema,
  litres: litreStringSchema.nullable(),
  sales: nonNegativeMoneyStringSchema.nullable(),
});
export type ReadingDto = z.infer<typeof readingSchema>;

export const collectionsSchema = z.object({
  cash: nonNegativeMoneyStringSchema,
  upi: nonNegativeMoneyStringSchema,
  card: nonNegativeMoneyStringSchema,
  total: nonNegativeMoneyStringSchema,
});
export type CollectionsDto = z.infer<typeof collectionsSchema>;

export const shiftSummarySchema = z.object({
  id: z.uuid(),
  shift_number: bigIdStringSchema,
  attendant_id: z.uuid(),
  status: shiftStatusSchema,
  version: z.number().int().positive(),
  opened_at: isoUtcStringSchema,
  submitted_at: isoUtcStringSchema.nullable(),
  reviewed_at: isoUtcStringSchema.nullable(),
  reviewed_by: z.uuid().nullable(),
  review_remark: z.string().min(1).max(500).nullable(),
  threshold: nonNegativeMoneyStringSchema,
  total_sales: nonNegativeMoneyStringSchema.nullable(),
  total_collections: nonNegativeMoneyStringSchema.nullable(),
  discrepancy: signedMoneyStringSchema.nullable(),
  flagged: z.boolean().nullable(),
  updated_at: isoUtcStringSchema,
});
export type ShiftSummaryDto = z.infer<typeof shiftSummarySchema>;

export const shiftDetailSchema = z.object({
  shift: shiftSummarySchema,
  readings: z.array(readingSchema),
  collections: collectionsSchema.nullable(),
});
export type ShiftDetailDto = z.infer<typeof shiftDetailSchema>;

export const meterPreviewSchema = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive(),
    readings: z.array(readingSchema),
    total_litres: totalLitreStringSchema,
    total_sales: nonNegativeMoneyStringSchema,
  })
  .strict();
export type MeterPreviewDto = z.infer<typeof meterPreviewSchema>;

export const reconciliationPreviewSchema = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive(),
    readings: z.array(readingSchema),
    total_litres: totalLitreStringSchema,
    total_sales: nonNegativeMoneyStringSchema,
    collections: collectionsSchema,
    total_collections: nonNegativeMoneyStringSchema,
    discrepancy: signedMoneyStringSchema,
    shortage: nonNegativeMoneyStringSchema,
    excess: nonNegativeMoneyStringSchema,
    threshold: nonNegativeMoneyStringSchema,
    flagged: z.boolean(),
  })
  .strict();
export type ReconciliationPreviewDto = z.infer<typeof reconciliationPreviewSchema>;

export const availabilitySchema = z.object({
  available: z.boolean(),
});
export type AvailabilityDto = z.infer<typeof availabilitySchema>;

export const currentShiftSchema = z.object({
  shift: shiftDetailSchema.nullable(),
});
export type CurrentShiftDto = z.infer<typeof currentShiftSchema>;

export const rpcErrorEnvelopeSchema = z.object({
  ok: z.literal(false),
  code: z.string().min(1),
  message: z.string().min(1),
});

export type RpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

export const profileDtoSchema = z.object({
  id: z.uuid(),
  full_name: z.string().trim().min(1).max(100),
  role: roleSchema,
  is_active: z.boolean(),
});
export type ProfileDto = z.infer<typeof profileDtoSchema>;

export const auditActorKindSchema = z.enum(["APP", "ADMIN"]);
export const auditEntityTypeSchema = z.enum(["SHIFT", "NOZZLE", "SETTINGS", "PROFILE"]);
export const auditActionSchema = z.enum([
  "SHIFT_OPENED",
  "READINGS_UPDATED",
  "COLLECTIONS_UPDATED",
  "SHIFT_SUBMITTED",
  "SHIFT_RETURNED",
  "SHIFT_APPROVED",
  "NOZZLE_CREATED",
  "NOZZLE_UPDATED",
  "PRICE_CHANGED",
  "THRESHOLD_CHANGED",
  "PROFILE_PROVISIONED",
  "PROFILE_ACTIVATED",
  "PROFILE_DEACTIVATED",
  "ACCOUNT_RECOVERY",
]);

export const auditSchema = z
  .object({
    id: bigIdStringSchema,
    shift_id: z.uuid().nullable(),
    actor_id: z.uuid().nullable(),
    actor_kind: auditActorKindSchema,
    operator_ref: z.string().min(1).max(120).nullable(),
    request_id: nonNilUuidSchema,
    action: auditActionSchema,
    entity_type: auditEntityTypeSchema,
    entity_id: z.string().min(1).max(100),
    before_data: z.record(z.string(), z.unknown()).nullable(),
    after_data: z.record(z.string(), z.unknown()).nullable(),
    remark: z.string().min(1).max(500).nullable(),
    created_at: isoUtcStringSchema,
  })
  .strict();
export type AuditDto = z.infer<typeof auditSchema>;

export function paginatedPageSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z
    .object({
      items: z.array(itemSchema),
      next_cursor: bigIdStringSchema.nullable(),
    })
    .strict();
}

export const pendingReviewsPageSchema = paginatedPageSchema(shiftSummarySchema);
export type PendingReviewsPageDto = z.infer<typeof pendingReviewsPageSchema>;

export const shiftAuditPageSchema = paginatedPageSchema(auditSchema);
export type ShiftAuditPageDto = z.infer<typeof shiftAuditPageSchema>;

export const attendantDisplaySchema = z
  .object({
    id: z.uuid(),
    full_name: z.string().trim().min(1).max(100),
    is_active: z.boolean(),
  })
  .strict();
export type AttendantDisplayDto = z.infer<typeof attendantDisplaySchema>;

export const managerPendingReviewItemSchema = z
  .object({
    shift: shiftSummarySchema,
    attendant: attendantDisplaySchema.nullable(),
  })
  .strict();
export type ManagerPendingReviewItemDto = z.infer<typeof managerPendingReviewItemSchema>;

export const managerPendingReviewsSchema = z
  .object({
    items: z.array(managerPendingReviewItemSchema),
    next_cursor: bigIdStringSchema.nullable(),
  })
  .strict();
export type ManagerPendingReviewsDto = z.infer<typeof managerPendingReviewsSchema>;

export const managerShiftReviewDetailSchema = z
  .object({
    detail: shiftDetailSchema,
    attendant: attendantDisplaySchema.nullable(),
    reviewer: attendantDisplaySchema.nullable(),
    audit: shiftAuditPageSchema,
  })
  .strict();
export type ManagerShiftReviewDetailDto = z.infer<typeof managerShiftReviewDetailSchema>;

export const nozzleCodeSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9_-]{1,24}$/));

export const positivePriceInputSchema = z
  .string()
  .regex(/^[0-9]{1,4}(\.[0-9]{1,2})?$/)
  .refine((value) => {
    const [whole, frac = ""] = value.split(".");
    return BigInt(whole + frac.padEnd(2, "0")) >= BigInt(1);
  }, "Price must be at least 0.01");

export const nozzleSchema = z
  .object({
    id: z.uuid(),
    code: z.string().regex(/^[A-Z0-9_-]{1,24}$/),
    product: productSchema,
    price_per_litre: positivePriceStringSchema,
    initial_reading: litreStringSchema,
    is_active: z.boolean(),
    created_by: z.uuid(),
    created_at: isoUtcStringSchema,
    updated_at: isoUtcStringSchema,
  })
  .strict();
export type NozzleDto = z.infer<typeof nozzleSchema>;

export const attendantNozzleSchema = z
  .object({
    id: z.uuid(),
    code: z.string().regex(/^[A-Z0-9_-]{1,24}$/),
    product: productSchema,
    price_per_litre: positivePriceStringSchema,
  })
  .strict();
export type AttendantNozzleDto = z.infer<typeof attendantNozzleSchema>;

export const settingsSchema = z
  .object({
    id: z.literal(1),
    discrepancy_threshold: nonNegativeMoneyStringSchema,
    updated_by: z.uuid().nullable(),
    updated_at: isoUtcStringSchema,
  })
  .strict();
export type SettingsDto = z.infer<typeof settingsSchema>;

export const createNozzleInputSchema = z
  .object({
    code: nozzleCodeSchema,
    product: productSchema,
    price_text: positivePriceInputSchema,
    initial_text: metreInputStringSchema,
  })
  .strict();
export type CreateNozzleInputDto = z.infer<typeof createNozzleInputSchema>;

export const nozzlePatchSchema = z
  .object({
    code: nozzleCodeSchema.optional(),
    product: productSchema.optional(),
    initial_reading: metreInputStringSchema.optional(),
    is_active: z.boolean().optional(),
    reactivation_verified: z.boolean().optional(),
  })
  .strict()
  .refine(
    (patch) =>
      patch.code !== undefined ||
      patch.product !== undefined ||
      patch.initial_reading !== undefined ||
      patch.is_active !== undefined,
    "At least one mutable nozzle field is required",
  )
  .refine(
    (patch) => patch.reactivation_verified === undefined || patch.is_active === true,
    "reactivation_verified is only permitted when reactivating an inactive nozzle",
  );
export type NozzlePatchDto = z.infer<typeof nozzlePatchSchema>;

export const attendantDashboardSchema = z
  .object({
    role: z.literal("ATTENDANT"),
    current_shift: shiftSummarySchema.nullable(),
    recent: z.array(shiftSummarySchema),
    available: z.boolean(),
  })
  .strict();
export type AttendantDashboardDto = z.infer<typeof attendantDashboardSchema>;

export const managerDashboardSchema = z
  .object({
    role: z.literal("MANAGER"),
    current_shift: shiftSummarySchema.nullable(),
    pending_count: z.number().int().nonnegative(),
    active_nozzle_count: z.number().int().nonnegative(),
    settings: settingsSchema,
  })
  .strict();
export type ManagerDashboardDto = z.infer<typeof managerDashboardSchema>;

export const dashboardSchema = z.discriminatedUnion("role", [
  attendantDashboardSchema,
  managerDashboardSchema,
]);
export type DashboardDto = z.infer<typeof dashboardSchema>;

export function codePaginatedPageSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z
    .object({
      items: z.array(itemSchema),
      next_cursor: z.string().regex(/^[A-Z0-9_-]{1,24}$/).nullable(),
    })
    .strict();
}

export const attendantNozzlesPageSchema = codePaginatedPageSchema(attendantNozzleSchema);
export type AttendantNozzlesPageDto = z.infer<typeof attendantNozzlesPageSchema>;

export const managerNozzlesPageSchema = codePaginatedPageSchema(nozzleSchema);
export type ManagerNozzlesPageDto = z.infer<typeof managerNozzlesPageSchema>;

export const shiftHistoryPageSchema = paginatedPageSchema(shiftSummarySchema);
export type ShiftHistoryPageDto = z.infer<typeof shiftHistoryPageSchema>;

export const dailySummaryCountsSchema = z
  .object({
    total: z.number().int().nonnegative(),
    approved: z.number().int().nonnegative(),
    submitted: z.number().int().nonnegative(),
    returned: z.number().int().nonnegative(),
    open: z.number().int().nonnegative(),
    unapproved: z.number().int().nonnegative(),
  })
  .strict();
export type DailySummaryCountsDto = z.infer<typeof dailySummaryCountsSchema>;

export const dailyApprovedTotalsSchema = z
  .object({
    petrol_litres: dailyLitreStringSchema,
    petrol_sales: nonNegativeMoneyStringSchema,
    diesel_litres: dailyLitreStringSchema,
    diesel_sales: nonNegativeMoneyStringSchema,
    total_litres: dailyLitreStringSchema,
    total_sales: nonNegativeMoneyStringSchema,
    cash: nonNegativeMoneyStringSchema,
    upi: nonNegativeMoneyStringSchema,
    card: nonNegativeMoneyStringSchema,
    total_collections: nonNegativeMoneyStringSchema,
    total_discrepancy: signedMoneyStringSchema,
    flagged_count: z.number().int().nonnegative(),
  })
  .strict();
export type DailyApprovedTotalsDto = z.infer<typeof dailyApprovedTotalsSchema>;

export const dailyShiftItemSchema = z
  .object({
    shift: shiftSummarySchema,
    attendant_name: z.string().trim().min(1).max(100).nullable(),
    included_in_approved_totals: z.boolean(),
  })
  .strict();
export type DailyShiftItemDto = z.infer<typeof dailyShiftItemSchema>;

export const managerDailySummarySchema = z
  .object({
    date: dailyDateStringSchema,
    timezone: z.literal("Asia/Kolkata"),
    day_start_utc: isoUtcStringSchema,
    day_end_utc: isoUtcStringSchema,
    counts: dailySummaryCountsSchema,
    approved_totals: dailyApprovedTotalsSchema,
    shifts: z.array(dailyShiftItemSchema),
    shifts_truncated: z.boolean(),
  })
  .strict();
export type ManagerDailySummaryDto = z.infer<typeof managerDailySummarySchema>;
