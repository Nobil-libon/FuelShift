"use server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getPublicConfig } from "@/lib/supabase/config";
import {
  callGetCurrentShift,
  callGetStationAvailability,
  callOpenShift,
} from "@/lib/rpc/shift-opening";
import {
  callPreviewMeterSales,
  callPreviewReconciliation,
  callSaveShiftDraft,
  callSubmitShift,
} from "@/lib/rpc/shift-draft";
import {
  callApproveShift,
  callGetShiftAudit,
  callGetShiftDetail,
  callReturnShift,
  loadManagerPendingReviews,
  loadManagerShiftReviewDetail,
} from "@/lib/rpc/shift-review";
import { createProfileDisplayClient } from "@/lib/supabase/profile-query";
import {
  callGetDashboard,
  callGetManagerDailySummary,
  callGetShiftHistory,
  loadAllAttendantNozzles,
} from "@/lib/rpc/station-reads";
import type {
  AttendantNozzleDto,
  AvailabilityDto,
  CollectionsInputDto,
  CurrentShiftDto,
  DashboardDto,
  ManagerDailySummaryDto,
  ManagerPendingReviewsDto,
  ManagerShiftReviewDetailDto,
  MeterPreviewDto,
  ReadingInputDto,
  ReconciliationPreviewDto,
  RpcResult,
  ShiftAuditPageDto,
  ShiftDetailDto,
  ShiftHistoryPageDto,
  ShiftStatus,
} from "@/types/contracts";

export async function openShiftAction(requestId: string): Promise<RpcResult<ShiftDetailDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  return callOpenShift(supabase, requestId);
}

export async function fetchStationAvailabilityAction(): Promise<RpcResult<AvailabilityDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireProfile();
  const supabase = await createClient();
  return callGetStationAvailability(supabase);
}

export async function fetchCurrentShiftAction(): Promise<RpcResult<CurrentShiftDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireProfile();
  const supabase = await createClient();
  return callGetCurrentShift(supabase);
}

export async function previewMeterSalesAction(
  shiftId: string,
  expectedVersion: number,
  readings: ReadonlyArray<ReadingInputDto>,
): Promise<RpcResult<MeterPreviewDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  return callPreviewMeterSales(supabase, shiftId, expectedVersion, readings);
}

export async function previewReconciliationAction(
  shiftId: string,
  expectedVersion: number,
  readings: ReadonlyArray<ReadingInputDto>,
  collections: CollectionsInputDto,
): Promise<RpcResult<ReconciliationPreviewDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  return callPreviewReconciliation(supabase, shiftId, expectedVersion, readings, collections);
}

export async function saveShiftDraftAction(
  requestId: string,
  shiftId: string,
  expectedVersion: number,
  readings: ReadonlyArray<ReadingInputDto>,
  collections: CollectionsInputDto,
): Promise<RpcResult<ShiftDetailDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  return callSaveShiftDraft(supabase, requestId, shiftId, expectedVersion, readings, collections);
}

export async function submitShiftAction(
  requestId: string,
  shiftId: string,
  expectedVersion: number,
): Promise<RpcResult<ShiftDetailDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  return callSubmitShift(supabase, requestId, shiftId, expectedVersion);
}

export async function fetchManagerPendingReviewsAction(
  beforeShiftNumber?: string | null,
  limit?: number,
): Promise<RpcResult<ManagerPendingReviewsDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return loadManagerPendingReviews(supabase, createProfileDisplayClient(supabase), {
    beforeShiftNumber,
    limit,
  });
}

export async function fetchManagerShiftReviewDetailAction(
  shiftId: string,
  beforeAuditId?: string | null,
  auditLimit?: number,
): Promise<RpcResult<ManagerShiftReviewDetailDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return loadManagerShiftReviewDetail(supabase, createProfileDisplayClient(supabase), shiftId, {
    beforeAuditId,
    limit: auditLimit,
  });
}

export async function fetchShiftDetailAction(shiftId: string): Promise<RpcResult<ShiftDetailDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireProfile();
  const supabase = await createClient();
  return callGetShiftDetail(supabase, shiftId);
}

export async function fetchShiftAuditAction(
  shiftId: string | null,
  beforeAuditId?: string | null,
  limit?: number,
): Promise<RpcResult<ShiftAuditPageDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireProfile();
  const supabase = await createClient();
  return callGetShiftAudit(supabase, { shiftId, beforeAuditId, limit });
}

export async function returnShiftAction(
  requestId: string,
  shiftId: string,
  expectedVersion: number,
  remark: string,
): Promise<RpcResult<ShiftDetailDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return callReturnShift(supabase, requestId, shiftId, expectedVersion, remark);
}

export async function approveShiftAction(
  requestId: string,
  shiftId: string,
  expectedVersion: number,
  remark: string,
): Promise<RpcResult<ShiftDetailDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return callApproveShift(supabase, requestId, shiftId, expectedVersion, remark);
}

export async function fetchDashboardAction(): Promise<RpcResult<DashboardDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireProfile();
  const supabase = await createClient();
  return callGetDashboard(supabase);
}

export async function fetchAttendantNozzlesAction(): Promise<RpcResult<AttendantNozzleDto[]>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("ATTENDANT");
  const supabase = await createClient();
  return loadAllAttendantNozzles(supabase);
}

export async function fetchShiftHistoryAction(
  status?: ShiftStatus | null,
  beforeShiftNumber?: string | null,
  limit?: number,
): Promise<RpcResult<ShiftHistoryPageDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireProfile();
  const supabase = await createClient();
  return callGetShiftHistory(supabase, { status, beforeShiftNumber, limit });
}

export async function fetchManagerDailySummaryAction(
  date?: string | null,
): Promise<RpcResult<ManagerDailySummaryDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return callGetManagerDailySummary(supabase, { date });
}
