"use server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getPublicConfig } from "@/lib/supabase/config";
import {
  callGetCurrentShift,
  callGetStationAvailability,
  callOpenShift,
} from "@/lib/rpc/shift-opening";
import type { AvailabilityDto, CurrentShiftDto, RpcResult, ShiftDetailDto } from "@/types/contracts";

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
