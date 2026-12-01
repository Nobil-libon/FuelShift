import { z } from "zod";
import {
  collectionsInputSchema,
  draftReadingsArraySchema,
  meterPreviewSchema,
  nonNilUuidSchema,
  reconciliationPreviewSchema,
  shiftDetailSchema,
  type CollectionsInputDto,
  type MeterPreviewDto,
  type ReadingInputDto,
  type ReconciliationPreviewDto,
  type RpcResult,
  type ShiftDetailDto,
} from "../../types/contracts";
import { parseRpcEnvelope, type RpcCaller } from "./envelope";

const positiveVersionSchema = z.number().int().positive();

const INVALID_INPUT_ERROR: RpcResult<never> = {
  ok: false,
  code: "INVALID_INPUT",
  message: "Submitted shift values are invalid.",
};

export async function callPreviewMeterSales(
  client: RpcCaller,
  shiftId: string,
  expectedVersion: number,
  readings: ReadonlyArray<ReadingInputDto>,
): Promise<RpcResult<MeterPreviewDto>> {
  const idParsed = z.uuid().safeParse(shiftId);
  const verParsed = positiveVersionSchema.safeParse(expectedVersion);
  const readingsParsed = draftReadingsArraySchema.safeParse(readings);
  if (!idParsed.success || !verParsed.success || !readingsParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("preview_meter_sales", {
    p_id: idParsed.data,
    p_expected_version: verParsed.data,
    p_readings: readingsParsed.data,
  });
  return parseRpcEnvelope(data, error, meterPreviewSchema);
}

export async function callPreviewReconciliation(
  client: RpcCaller,
  shiftId: string,
  expectedVersion: number,
  readings: ReadonlyArray<ReadingInputDto>,
  collections: CollectionsInputDto,
): Promise<RpcResult<ReconciliationPreviewDto>> {
  const idParsed = z.uuid().safeParse(shiftId);
  const verParsed = positiveVersionSchema.safeParse(expectedVersion);
  const readingsParsed = draftReadingsArraySchema.safeParse(readings);
  const collectionsParsed = collectionsInputSchema.safeParse(collections);
  if (!idParsed.success || !verParsed.success || !readingsParsed.success || !collectionsParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("preview_reconciliation", {
    p_id: idParsed.data,
    p_expected_version: verParsed.data,
    p_readings: readingsParsed.data,
    p_collections: collectionsParsed.data,
  });
  return parseRpcEnvelope(data, error, reconciliationPreviewSchema);
}

export async function callSaveShiftDraft(
  client: RpcCaller,
  requestId: string,
  shiftId: string,
  expectedVersion: number,
  readings: ReadonlyArray<ReadingInputDto>,
  collections: CollectionsInputDto,
): Promise<RpcResult<ShiftDetailDto>> {
  const reqParsed = nonNilUuidSchema.safeParse(requestId);
  const idParsed = z.uuid().safeParse(shiftId);
  const verParsed = positiveVersionSchema.safeParse(expectedVersion);
  const readingsParsed = draftReadingsArraySchema.safeParse(readings);
  const collectionsParsed = collectionsInputSchema.safeParse(collections);
  if (
    !reqParsed.success ||
    !idParsed.success ||
    !verParsed.success ||
    !readingsParsed.success ||
    !collectionsParsed.success
  ) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("save_shift_draft", {
    p_request_id: reqParsed.data,
    p_id: idParsed.data,
    p_expected_version: verParsed.data,
    p_readings: readingsParsed.data,
    p_collections: collectionsParsed.data,
  });
  return parseRpcEnvelope(data, error, shiftDetailSchema);
}

export async function callSubmitShift(
  client: RpcCaller,
  requestId: string,
  shiftId: string,
  expectedVersion: number,
): Promise<RpcResult<ShiftDetailDto>> {
  const reqParsed = nonNilUuidSchema.safeParse(requestId);
  const idParsed = z.uuid().safeParse(shiftId);
  const verParsed = positiveVersionSchema.safeParse(expectedVersion);
  if (!reqParsed.success || !idParsed.success || !verParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("submit_shift", {
    p_request_id: reqParsed.data,
    p_id: idParsed.data,
    p_expected_version: verParsed.data,
  });
  return parseRpcEnvelope(data, error, shiftDetailSchema);
}
