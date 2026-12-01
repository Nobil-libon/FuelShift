"use server";
import { requireRole } from "@/lib/auth/session";
import {
  callChangePrice,
  callCreateNozzle,
  callSetThreshold,
  callUpdateNozzle,
} from "@/lib/rpc/station-config";
import { loadAllManagerNozzles } from "@/lib/rpc/station-reads";
import { createClient } from "@/lib/supabase/server";
import { getPublicConfig } from "@/lib/supabase/config";
import type {
  CreateNozzleInputDto,
  NozzleDto,
  NozzlePatchDto,
  RpcResult,
  SettingsDto,
} from "@/types/contracts";

export async function fetchManagerNozzlesAction(): Promise<RpcResult<NozzleDto[]>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return loadAllManagerNozzles(supabase);
}

export async function setThresholdAction(
  requestId: string,
  amountText: string,
): Promise<RpcResult<SettingsDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return callSetThreshold(supabase, requestId, amountText);
}

export async function changePriceAction(
  requestId: string,
  nozzleId: string,
  priceText: string,
): Promise<RpcResult<NozzleDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return callChangePrice(supabase, requestId, nozzleId, priceText);
}

export async function createNozzleAction(
  requestId: string,
  input: CreateNozzleInputDto,
): Promise<RpcResult<NozzleDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return callCreateNozzle(supabase, requestId, input);
}

export async function updateNozzleAction(
  requestId: string,
  nozzleId: string,
  patch: NozzlePatchDto,
): Promise<RpcResult<NozzleDto>> {
  if (!getPublicConfig()) {
    return { ok: false, code: "UNAUTHENTICATED", message: "Authentication required." };
  }
  await requireRole("MANAGER");
  const supabase = await createClient();
  return callUpdateNozzle(supabase, requestId, nozzleId, patch);
}
