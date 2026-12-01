import { z } from "zod";
import {
  pageLimitSchema,
  positiveBigIdCursorSchema,
  rpcErrorEnvelopeSchema,
  type RpcResult,
} from "../../types/contracts";

export interface RpcCaller {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

export const SAFE_FALLBACK_ERROR: RpcResult<never> = {
  ok: false,
  code: "INTERNAL",
  message: "Operation could not be completed. Please try again.",
};

export function validateBigIdPagination(
  cursor: string | null | undefined,
  limit: number | undefined,
): { ok: true; cursor: string | null; limit: number } | { ok: false } {
  if ((limit as unknown) === null) {
    return { ok: false };
  }
  const limitParsed = pageLimitSchema.safeParse(limit ?? 20);
  if (!limitParsed.success) {
    return { ok: false };
  }
  if (cursor === undefined || cursor === null) {
    return { ok: true, cursor: null, limit: limitParsed.data };
  }
  const cursorParsed = positiveBigIdCursorSchema.safeParse(cursor);
  if (!cursorParsed.success) {
    return { ok: false };
  }
  return { ok: true, cursor: cursorParsed.data, limit: limitParsed.data };
}

export function parseRpcEnvelope<T>(
  raw: unknown,
  rpcError: { message?: string } | null,
  dataSchema: z.ZodType<T>,
): RpcResult<T> {
  if (rpcError || typeof raw !== "object" || raw === null) return SAFE_FALLBACK_ERROR;
  const candidate = raw as { ok?: unknown; data?: unknown };
  if (candidate.ok === true) {
    const dataParsed = dataSchema.safeParse(candidate.data);
    return dataParsed.success ? { ok: true, data: dataParsed.data } : SAFE_FALLBACK_ERROR;
  }
  const errParsed = rpcErrorEnvelopeSchema.safeParse(raw);
  return errParsed.success ? errParsed.data : SAFE_FALLBACK_ERROR;
}
