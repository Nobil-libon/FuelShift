import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getPublicConfig } from "@/lib/supabase/config";
import { parseProfile } from "@/lib/auth/profile";
import { createProfileDisplayClient } from "@/lib/supabase/profile-query";
import {
  callGetShiftAudit,
  callGetShiftDetail,
  loadProfileDisplayMap,
} from "@/lib/rpc/shift-review";
import { buildShiftPdfDocument } from "@/lib/pdf/shift-report";
import { shortUuid } from "@/lib/shifts/presentation";
import { nonNilUuidSchema, type AuditDto } from "@/types/contracts";

export const dynamic = "force-dynamic";

function noStoreError(status: number, code: string, message: string) {
  return NextResponse.json(
    { ok: false, code, message },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
      },
    },
  );
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!getPublicConfig()) {
    return noStoreError(401, "UNAUTHENTICATED", "Authentication required.");
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return noStoreError(401, "UNAUTHENTICATED", "Authentication required.");
  }

  const { data: profileData, error: profileError } = await supabase.rpc("get_my_profile");
  const profile = profileError ? null : parseProfile(profileData, user.id);
  if (!profile) {
    return noStoreError(403, "FORBIDDEN", "Access denied.");
  }

  const { id } = await context.params;
  const parsedId = nonNilUuidSchema.safeParse(id);
  if (!parsedId.success) {
    return noStoreError(400, "INVALID_INPUT", "Valid shift id is required.");
  }

  // Database RPCs enforce role & ownership independently on both detail and audit reads.
  const [detailRes, firstAuditRes] = await Promise.all([
    callGetShiftDetail(supabase, parsedId.data),
    callGetShiftAudit(supabase, { shiftId: parsedId.data, limit: 50 }),
  ]);

  if (!detailRes.ok) {
    const status =
      detailRes.code === "NOT_FOUND"
        ? 404
        : detailRes.code === "FORBIDDEN"
          ? 403
          : detailRes.code === "UNAUTHENTICATED"
            ? 401
            : 400;
    return noStoreError(status, detailRes.code, detailRes.message);
  }

  if (!firstAuditRes.ok) {
    const status =
      firstAuditRes.code === "NOT_FOUND"
        ? 404
        : firstAuditRes.code === "FORBIDDEN"
          ? 403
          : 500;
    return noStoreError(status, firstAuditRes.code, firstAuditRes.message);
  }

  const auditItems: AuditDto[] = [...firstAuditRes.data.items];
  let cursor = firstAuditRes.data.next_cursor;
  for (let pageIndex = 0; pageIndex < 4 && cursor; pageIndex += 1) {
    const nextAuditRes = await callGetShiftAudit(supabase, {
      shiftId: parsedId.data,
      beforeAuditId: cursor,
      limit: 50,
    });
    if (!nextAuditRes.ok) break;
    auditItems.push(...nextAuditRes.data.items);
    cursor = nextAuditRes.data.next_cursor;
  }

  const { shift } = detailRes.data;
  let attendantDisplay = profile.full_name;
  let reviewerDisplay: string | null = shift.reviewed_by ? shortUuid(shift.reviewed_by) : null;

  if (profile.role === "MANAGER") {
    const displayMap = await loadProfileDisplayMap(createProfileDisplayClient(supabase), [
      shift.attendant_id,
      shift.reviewed_by,
    ]);
    attendantDisplay =
      displayMap.get(shift.attendant_id)?.full_name ?? shortUuid(shift.attendant_id);
    reviewerDisplay = shift.reviewed_by
      ? displayMap.get(shift.reviewed_by)?.full_name ?? shortUuid(shift.reviewed_by)
      : null;
  }

  const pdfBytes = await buildShiftPdfDocument({
    detail: detailRes.data,
    auditItems,
    attendantDisplay,
    reviewerDisplay,
    viewerRole: profile.role,
  });

  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="fuelshift-shift-${shift.shift_number}.pdf"`,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
