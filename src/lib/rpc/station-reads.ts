import { z } from "zod";
import {
  attendantNozzlesPageSchema,
  dailyDateStringSchema,
  dashboardSchema,
  managerDailySummarySchema,
  managerNozzlesPageSchema,
  nozzleCodeSchema,
  pageLimitSchema,
  shiftHistoryPageSchema,
  shiftStatusSchema,
  type AttendantNozzleDto,
  type AttendantNozzlesPageDto,
  type DashboardDto,
  type ManagerDailySummaryDto,
  type ManagerNozzlesPageDto,
  type NozzleDto,
  type RpcResult,
  type ShiftHistoryPageDto,
  type ShiftStatus,
} from "../../types/contracts";
import { parseRpcEnvelope, validateBigIdPagination, type RpcCaller } from "./envelope";

const INVALID_INPUT_ERROR: RpcResult<never> = {
  ok: false,
  code: "INVALID_INPUT",
  message: "Query parameters are invalid.",
};

function validateCodePagination(
  afterCode: string | null | undefined,
  limit: number | undefined,
): { ok: true; afterCode: string | null; limit: number } | { ok: false } {
  if ((limit as unknown) === null) {
    return { ok: false };
  }
  const limitParsed = pageLimitSchema.safeParse(limit ?? 20);
  if (!limitParsed.success) {
    return { ok: false };
  }
  if (afterCode === undefined || afterCode === null) {
    return { ok: true, afterCode: null, limit: limitParsed.data };
  }
  const codeParsed = nozzleCodeSchema.safeParse(afterCode);
  if (!codeParsed.success || codeParsed.data !== afterCode) {
    return { ok: false };
  }
  return { ok: true, afterCode: codeParsed.data, limit: limitParsed.data };
}

export async function callGetDashboard(client: RpcCaller): Promise<RpcResult<DashboardDto>> {
  const { data, error } = await client.rpc("get_dashboard");
  return parseRpcEnvelope(data, error, dashboardSchema);
}

export async function callGetAttendantNozzles(
  client: RpcCaller,
  options: { afterCode?: string | null; limit?: number } = {},
): Promise<RpcResult<AttendantNozzlesPageDto>> {
  const page = validateCodePagination(options.afterCode, options.limit);
  if (!page.ok) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("get_active_nozzles", {
    p_after_code: page.afterCode,
    p_limit: page.limit,
  });
  return parseRpcEnvelope(data, error, attendantNozzlesPageSchema);
}

export async function callGetManagerNozzles(
  client: RpcCaller,
  options: { afterCode?: string | null; limit?: number } = {},
): Promise<RpcResult<ManagerNozzlesPageDto>> {
  const page = validateCodePagination(options.afterCode, options.limit);
  if (!page.ok) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("get_active_nozzles", {
    p_after_code: page.afterCode,
    p_limit: page.limit,
  });
  return parseRpcEnvelope(data, error, managerNozzlesPageSchema);
}

async function collectAllCodePages<T>(
  fetchPage: (cursor: string | null) => Promise<RpcResult<{ items: T[]; next_cursor: string | null }>>,
): Promise<RpcResult<T[]>> {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i += 1) {
    const res = await fetchPage(cursor);
    if (!res.ok) return res;
    items.push(...res.data.items);
    if (!res.data.next_cursor) {
      return { ok: true, data: items };
    }
    cursor = res.data.next_cursor;
  }
  return { ok: true, data: items };
}

export function loadAllAttendantNozzles(
  client: RpcCaller,
): Promise<RpcResult<AttendantNozzleDto[]>> {
  return collectAllCodePages((cursor) =>
    callGetAttendantNozzles(client, { afterCode: cursor, limit: 50 }),
  );
}

export function loadAllManagerNozzles(client: RpcCaller): Promise<RpcResult<NozzleDto[]>> {
  return collectAllCodePages((cursor) =>
    callGetManagerNozzles(client, { afterCode: cursor, limit: 50 }),
  );
}

export async function callGetShiftHistory(
  client: RpcCaller,
  options: { status?: ShiftStatus | null; beforeShiftNumber?: string | null; limit?: number } = {},
): Promise<RpcResult<ShiftHistoryPageDto>> {
  const page = validateBigIdPagination(options.beforeShiftNumber, options.limit);
  if (!page.ok) {
    return INVALID_INPUT_ERROR;
  }
  let normalizedStatus: ShiftStatus | null = null;
  if (options.status !== undefined && options.status !== null) {
    const statusParsed = shiftStatusSchema.safeParse(options.status);
    if (!statusParsed.success) {
      return INVALID_INPUT_ERROR;
    }
    normalizedStatus = statusParsed.data;
  }
  const { data, error } = await client.rpc("get_shift_history", {
    p_status: normalizedStatus,
    p_before_shift_number: page.cursor,
    p_limit: page.limit,
  });
  return parseRpcEnvelope(data, error, shiftHistoryPageSchema);
}

export async function callGetManagerDailySummary(
  client: RpcCaller,
  options: { date?: string | null } = {},
): Promise<RpcResult<ManagerDailySummaryDto>> {
  let normalizedDate: string | null = null;
  if (options.date !== undefined && options.date !== null && options.date !== "") {
    const parsed = dailyDateStringSchema.safeParse(options.date);
    if (!parsed.success) {
      return INVALID_INPUT_ERROR;
    }
    normalizedDate = parsed.data;
  }
  const { data, error } = await client.rpc("get_manager_daily_summary", {
    p_date: normalizedDate,
  });
  return parseRpcEnvelope(data, error, managerDailySummarySchema);
}

export function isUuidString(value: unknown): value is string {
  return z.uuid().safeParse(value).success;
}
