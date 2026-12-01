import { z } from "zod";
import {
  availabilitySchema,
  currentShiftSchema,
  nonNilUuidSchema,
  rpcErrorEnvelopeSchema,
  shiftDetailSchema,
  type AvailabilityDto,
  type CurrentShiftDto,
  type RpcResult,
  type ShiftDetailDto,
} from "../../types/contracts";

export interface RpcCaller {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

const SAFE_FALLBACK_ERROR: RpcResult<never> = {
  ok: false,
  code: "INTERNAL",
  message: "Operation could not be completed. Please try again.",
};

function parseRpcEnvelope<T>(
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

export async function callOpenShift(
  client: RpcCaller,
  requestId: string,
): Promise<RpcResult<ShiftDetailDto>> {
  const validId = nonNilUuidSchema.safeParse(requestId);
  if (!validId.success) {
    return { ok: false, code: "INVALID_INPUT", message: "Valid request ID is required." };
  }
  const { data, error } = await client.rpc("open_shift", { p_request_id: validId.data });
  return parseRpcEnvelope(data, error, shiftDetailSchema);
}

export async function callGetStationAvailability(
  client: RpcCaller,
): Promise<RpcResult<AvailabilityDto>> {
  const { data, error } = await client.rpc("get_station_availability");
  return parseRpcEnvelope(data, error, availabilitySchema);
}

export async function callGetCurrentShift(
  client: RpcCaller,
): Promise<RpcResult<CurrentShiftDto>> {
  const { data, error } = await client.rpc("get_current_shift");
  return parseRpcEnvelope(data, error, currentShiftSchema);
}
