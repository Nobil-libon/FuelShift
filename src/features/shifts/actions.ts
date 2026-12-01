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
import type {
  AvailabilityDto,
  CollectionsInputDto,
  CurrentShiftDto,
  MeterPreviewDto,
  ReadingInputDto,
  ReconciliationPreviewDto,
  RpcResult,
  ShiftDetailDto,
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
