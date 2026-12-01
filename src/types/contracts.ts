import { z } from "zod";
import { roleSchema } from "../lib/auth/profile";

export const productSchema = z.enum(["PETROL", "DIESEL"]);
export type Product = z.infer<typeof productSchema>;

export const shiftStatusSchema = z.enum(["OPEN", "SUBMITTED", "RETURNED", "APPROVED"]);
export type ShiftStatus = z.infer<typeof shiftStatusSchema>;

export const litreStringSchema = z.string().regex(/^[0-9]{1,9}\.[0-9]{3}$/);
export const positivePriceStringSchema = z
  .string()
  .regex(/^[0-9]{1,4}\.[0-9]{2}$/)
  .refine((value) => value !== "0.00", "Price must be positive");
export const nonNegativeMoneyStringSchema = z.string().regex(/^[0-9]{1,18}\.[0-9]{2}$/);
export const signedMoneyStringSchema = z.string().regex(/^-?[0-9]{1,18}\.[0-9]{2}$/);
export const bigIdStringSchema = z.string().regex(/^[1-9][0-9]*$/);
export const isoUtcStringSchema = z.string().min(1);
export const nonNilUuidSchema = z
  .uuid()
  .refine((value) => value !== "00000000-0000-0000-0000-000000000000", "Nil UUID is rejected");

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

export function rpcSuccessSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.union([
    z.object({ ok: z.literal(true), data: dataSchema }),
    rpcErrorEnvelopeSchema,
  ]);
}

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
