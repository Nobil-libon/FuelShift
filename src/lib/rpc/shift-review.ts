import { z } from "zod";
import {
  attendantDisplaySchema,
  pageLimitSchema,
  pendingReviewsPageSchema,
  positiveBigIdCursorSchema,
  profileDtoSchema,
  reviewRemarkSchema,
  shiftAuditPageSchema,
  shiftDetailSchema,
  nonNilUuidSchema,
  type AttendantDisplayDto,
  type ManagerPendingReviewsDto,
  type ManagerShiftReviewDetailDto,
  type PendingReviewsPageDto,
  type RpcResult,
  type ShiftAuditPageDto,
  type ShiftDetailDto,
} from "../../types/contracts";
import { parseRpcEnvelope, type RpcCaller } from "./envelope";

const positiveVersionSchema = z.number().int().positive();

const INVALID_INPUT_ERROR: RpcResult<never> = {
  ok: false,
  code: "INVALID_INPUT",
  message: "Submitted review parameters are invalid.",
};

export interface ProfileDisplayQueryClient {
  fetchProfilesByIds(
    ids: ReadonlyArray<string>,
  ): Promise<{ data: unknown[] | null; error: unknown }>;
}

function validatePaginationOptions(
  cursor: string | null | undefined,
  limit: number | undefined,
): { ok: true; cursor: string | null; limit: number } | { ok: false } {
  if ((limit as unknown) === null) {
    return { ok: false };
  }
  const effectiveLimit = limit ?? 20;
  const limitParsed = pageLimitSchema.safeParse(effectiveLimit);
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

export async function callGetManagerPendingReviews(
  client: RpcCaller,
  options: { beforeShiftNumber?: string | null; limit?: number } = {},
): Promise<RpcResult<PendingReviewsPageDto>> {
  const page = validatePaginationOptions(options.beforeShiftNumber, options.limit);
  if (!page.ok) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("get_manager_pending_reviews", {
    p_before_shift_number: page.cursor,
    p_limit: page.limit,
  });
  return parseRpcEnvelope(data, error, pendingReviewsPageSchema);
}

export async function callGetShiftDetail(
  client: RpcCaller,
  shiftId: string,
): Promise<RpcResult<ShiftDetailDto>> {
  const idParsed = z.uuid().safeParse(shiftId);
  if (!idParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc("get_shift_detail", { p_id: idParsed.data });
  return parseRpcEnvelope(data, error, shiftDetailSchema);
}

export async function callGetShiftAudit(
  client: RpcCaller,
  options: { shiftId?: string | null; beforeAuditId?: string | null; limit?: number } = {},
): Promise<RpcResult<ShiftAuditPageDto>> {
  const page = validatePaginationOptions(options.beforeAuditId, options.limit);
  if (!page.ok) {
    return INVALID_INPUT_ERROR;
  }
  let normalizedShiftId: string | null = null;
  if (options.shiftId !== undefined && options.shiftId !== null) {
    const shiftParsed = z.uuid().safeParse(options.shiftId);
    if (!shiftParsed.success) {
      return INVALID_INPUT_ERROR;
    }
    normalizedShiftId = shiftParsed.data;
  }
  const { data, error } = await client.rpc("get_shift_audit", {
    p_shift_id: normalizedShiftId,
    p_before_audit_id: page.cursor,
    p_limit: page.limit,
  });
  return parseRpcEnvelope(data, error, shiftAuditPageSchema);
}

async function callReviewDecision(
  client: RpcCaller,
  fnName: "return_shift" | "approve_shift",
  requestId: string,
  shiftId: string,
  expectedVersion: number,
  remark: string,
): Promise<RpcResult<ShiftDetailDto>> {
  const reqParsed = nonNilUuidSchema.safeParse(requestId);
  const idParsed = z.uuid().safeParse(shiftId);
  const verParsed = positiveVersionSchema.safeParse(expectedVersion);
  const remarkParsed = reviewRemarkSchema.safeParse(remark);
  if (!reqParsed.success || !idParsed.success || !verParsed.success || !remarkParsed.success) {
    return INVALID_INPUT_ERROR;
  }
  const { data, error } = await client.rpc(fnName, {
    p_request_id: reqParsed.data,
    p_id: idParsed.data,
    p_expected_version: verParsed.data,
    p_remark: remarkParsed.data,
  });
  return parseRpcEnvelope(data, error, shiftDetailSchema);
}

export function callReturnShift(
  client: RpcCaller,
  requestId: string,
  shiftId: string,
  expectedVersion: number,
  remark: string,
): Promise<RpcResult<ShiftDetailDto>> {
  return callReviewDecision(client, "return_shift", requestId, shiftId, expectedVersion, remark);
}

export function callApproveShift(
  client: RpcCaller,
  requestId: string,
  shiftId: string,
  expectedVersion: number,
  remark: string,
): Promise<RpcResult<ShiftDetailDto>> {
  return callReviewDecision(client, "approve_shift", requestId, shiftId, expectedVersion, remark);
}

export async function loadProfileDisplayMap(
  client: ProfileDisplayQueryClient,
  profileIds: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, AttendantDisplayDto>> {
  const uniqueIds = Array.from(
    new Set(
      profileIds.filter((id): id is string => typeof id === "string" && z.uuid().safeParse(id).success),
    ),
  );
  const map = new Map<string, AttendantDisplayDto>();
  if (uniqueIds.length === 0) {
    return map;
  }
  const { data, error } = await client.fetchProfilesByIds(uniqueIds);
  if (error || !Array.isArray(data)) {
    return map;
  }
  for (const row of data) {
    const parsed = profileDtoSchema.safeParse(row);
    if (parsed.success) {
      const display = attendantDisplaySchema.safeParse({
        id: parsed.data.id,
        full_name: parsed.data.full_name,
        is_active: parsed.data.is_active,
      });
      if (display.success) {
        map.set(display.data.id, display.data);
      }
    }
  }
  return map;
}

export async function loadManagerPendingReviews(
  rpcClient: RpcCaller,
  profileClient: ProfileDisplayQueryClient,
  options: { beforeShiftNumber?: string | null; limit?: number } = {},
): Promise<RpcResult<ManagerPendingReviewsDto>> {
  const pageResult = await callGetManagerPendingReviews(rpcClient, options);
  if (!pageResult.ok) {
    return pageResult;
  }
  const displayMap = await loadProfileDisplayMap(
    profileClient,
    pageResult.data.items.map((item) => item.attendant_id),
  );
  return {
    ok: true,
    data: {
      items: pageResult.data.items.map((shift) => ({
        shift,
        attendant: displayMap.get(shift.attendant_id) ?? null,
      })),
      next_cursor: pageResult.data.next_cursor,
    },
  };
}

export async function loadManagerShiftReviewDetail(
  rpcClient: RpcCaller,
  profileClient: ProfileDisplayQueryClient,
  shiftId: string,
  auditOptions: { beforeAuditId?: string | null; limit?: number } = {},
): Promise<RpcResult<ManagerShiftReviewDetailDto>> {
  const detailResult = await callGetShiftDetail(rpcClient, shiftId);
  if (!detailResult.ok) {
    return detailResult;
  }
  const auditResult = await callGetShiftAudit(rpcClient, {
    shiftId,
    beforeAuditId: auditOptions.beforeAuditId,
    limit: auditOptions.limit,
  });
  if (!auditResult.ok) {
    return auditResult;
  }
  const { shift } = detailResult.data;
  const displayMap = await loadProfileDisplayMap(profileClient, [
    shift.attendant_id,
    shift.reviewed_by,
  ]);
  return {
    ok: true,
    data: {
      detail: detailResult.data,
      attendant: displayMap.get(shift.attendant_id) ?? null,
      reviewer: shift.reviewed_by ? (displayMap.get(shift.reviewed_by) ?? null) : null,
      audit: auditResult.data,
    },
  };
}
