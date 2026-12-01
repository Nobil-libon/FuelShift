import {
  availabilitySchema,
  currentShiftSchema,
  nonNilUuidSchema,
  shiftDetailSchema,
  type AvailabilityDto,
  type CurrentShiftDto,
  type RpcResult,
  type ShiftDetailDto,
} from "../../types/contracts";
import { parseRpcEnvelope, type RpcCaller } from "./envelope";

export type { RpcCaller };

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
