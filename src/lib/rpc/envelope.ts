import { z } from "zod";
import { rpcErrorEnvelopeSchema, type RpcResult } from "../../types/contracts";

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
