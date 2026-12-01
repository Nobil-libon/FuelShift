import { z } from "zod";
import {
  createNozzleInputSchema,
  moneyInputStringSchema,
  nonNilUuidSchema,
  nozzlePatchSchema,
  nozzleSchema,
  positivePriceInputSchema,
  settingsSchema,
  type CreateNozzleInputDto,
  type NozzleDto,
  type NozzlePatchDto,
  type RpcResult,
  type SettingsDto,
} from "../../types/contracts";
import { parseRpcEnvelope, type RpcCaller } from "./envelope";

const INVALID_INPUT_ERROR: RpcResult<never> = {
  ok: false,
  code: "INVALID_INPUT",
  message: "Submitted station configuration values are invalid.",
};

export async function callSetThreshold(
  client: RpcCaller,
  requestId: string,
  amountText: string,
): Promise<RpcResult<SettingsDto>> {
  const reqParsed = nonNilUuidSchema.safeParse(requestId);
  const amountParsed = moneyInputStringSchema.safeParse(amountText);
  if (!reqParsed.success || !amountParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("set_threshold", {
    p_request_id: reqParsed.data,
    p_amount_text: amountParsed.data,
  });
  return parseRpcEnvelope(data, error, settingsSchema);
}

export async function callChangePrice(
  client: RpcCaller,
  requestId: string,
  nozzleId: string,
  priceText: string,
): Promise<RpcResult<NozzleDto>> {
  const reqParsed = nonNilUuidSchema.safeParse(requestId);
  const idParsed = z.uuid().safeParse(nozzleId);
  const priceParsed = positivePriceInputSchema.safeParse(priceText);
  if (!reqParsed.success || !idParsed.success || !priceParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("change_price", {
    p_request_id: reqParsed.data,
    p_id: idParsed.data,
    p_price_text: priceParsed.data,
  });
  return parseRpcEnvelope(data, error, nozzleSchema);
}

export async function callCreateNozzle(
  client: RpcCaller,
  requestId: string,
  input: CreateNozzleInputDto,
): Promise<RpcResult<NozzleDto>> {
  const reqParsed = nonNilUuidSchema.safeParse(requestId);
  const inputParsed = createNozzleInputSchema.safeParse(input);
  if (!reqParsed.success || !inputParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("create_nozzle", {
    p_request_id: reqParsed.data,
    p_code: inputParsed.data.code,
    p_product: inputParsed.data.product,
    p_price_text: inputParsed.data.price_text,
    p_initial_text: inputParsed.data.initial_text,
  });
  return parseRpcEnvelope(data, error, nozzleSchema);
}

export async function callUpdateNozzle(
  client: RpcCaller,
  requestId: string,
  nozzleId: string,
  patch: NozzlePatchDto,
): Promise<RpcResult<NozzleDto>> {
  const reqParsed = nonNilUuidSchema.safeParse(requestId);
  const idParsed = z.uuid().safeParse(nozzleId);
  const patchParsed = nozzlePatchSchema.safeParse(patch);
  if (!reqParsed.success || !idParsed.success || !patchParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("update_nozzle", {
    p_request_id: reqParsed.data,
    p_id: idParsed.data,
    p_patch: patchParsed.data,
  });
  return parseRpcEnvelope(data, error, nozzleSchema);
}
