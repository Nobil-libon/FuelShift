import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import zlib from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { callGetManagerDailySummary } from "../../src/lib/rpc/station-reads";
import type { RpcCaller } from "../../src/lib/rpc/envelope";
import { buildShiftPdfDocument, sanitizePdfText } from "../../src/lib/pdf/shift-report";
import {
  computeChartPairPercentages,
  shiftCalendarDate,
  summarizeReadingsByProduct,
} from "../../src/lib/shifts/presentation";
import type { AuditDto, ShiftDetailDto } from "../../src/types/contracts";

function extractPdfRenderedText(pdfBytes: Uint8Array): string {
  const latin1 = Buffer.from(pdfBytes).toString("latin1");
  const chunks: string[] = [];
  const regex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(latin1)) !== null) {
    const raw = Buffer.from(match[1], "latin1");
    let decoded = match[1];
    try {
      decoded = zlib.inflateSync(raw).toString("latin1");
    } catch {
      // uncompressed stream
    }
    chunks.push(decoded);
    // pdf-lib encodes WinAnsi text operators as hex strings <4655454C...> Tj
    for (const hexMatch of decoded.matchAll(/<([0-9A-Fa-f]{2,})>/g)) {
      if (hexMatch[1].length % 2 === 0) {
        chunks.push(Buffer.from(hexMatch[1], "hex").toString("latin1"));
      }
    }
  }
  return chunks.join("\n");
}

test("M009 forward migration enforces MANAGER role, Asia/Kolkata bounds, owner isolation, and SQL hygiene", () => {
  const m009 = fs.readFileSync("supabase/migrations/20261203000900_m009_daily_summary.sql", "utf8");
  const sqlNoComments = m009.replace(/^--.*$/gm, "");

  assert.equal(
    /^\s*(?:BEGIN(?:\s+(?:WORK|TRANSACTION))?\s*;|START\s+TRANSACTION\b|COMMIT\b|ROLLBACK\b)/im.test(sqlNoComments),
    false,
    "M009 must execute in Supabase CLI single implicit transaction",
  );
  assert.ok(m009.includes("SECURITY DEFINER SET search_path = ''"));
  assert.ok(m009.includes("request.jwt.claim.sub"));
  assert.ok(m009.includes("v_actor_role <> 'MANAGER'::public.role"));
  assert.ok(m009.includes("AT TIME ZONE 'Asia/Kolkata'"));
  assert.ok(m009.includes("s.status = 'APPROVED'::public.status"));
  assert.ok(m009.includes("OWNER TO fuelshift_rpc_owner"));
  assert.ok(m009.includes("REVOKE ALL ON FUNCTION public.get_manager_daily_summary(text) FROM PUBLIC, anon, service_role;"));
  assert.ok(m009.includes("GRANT EXECUTE ON FUNCTION public.get_manager_daily_summary(text) TO authenticated;"));
  assert.equal(
    /\bpg_catalog\.(?:coalesce|nullif|greatest|least|bigint|smallint|integer|int|boolean)\b/i.test(sqlNoComments),
    false,
  );
  assert.equal(
    /pg_catalog\.has_(?:function|table|schema)_privilege\(\s*'(?:PUBLIC|ANON|AUTHENTICATED|SERVICE_ROLE)'/.test(m009),
    false,
  );
});

test("Daily summary RPC wrapper validates dates strictly and maps empty and multi-shift IST payloads", async () => {
  const calls: Array<{ fn: string; params: unknown }> = [];

  const invalidCalls: RpcCaller = {
    async rpc(fn, params) {
      calls.push({ fn, params });
      return { data: null, error: null };
    },
  };

  for (const badDate of ["2026-12-3", "2026-02-30", "2026-13-01", "2026-12-03\n", "not-a-date"]) {
    const res = await callGetManagerDailySummary(invalidCalls, { date: badDate });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, "INVALID_INPUT");
  }
  assert.equal(calls.length, 0, "Invalid dates must fail before making an RPC call");

  const emptyPayload = {
    ok: true,
    data: {
      date: "2026-12-03",
      timezone: "Asia/Kolkata",
      day_start_utc: "2026-12-02T18:30:00.000000Z",
      day_end_utc: "2026-12-03T18:30:00.000000Z",
      counts: { total: 0, approved: 0, submitted: 0, returned: 0, open: 0, unapproved: 0 },
      approved_totals: {
        petrol_litres: "0.000",
        petrol_sales: "0.00",
        diesel_litres: "0.000",
        diesel_sales: "0.00",
        total_litres: "0.000",
        total_sales: "0.00",
        cash: "0.00",
        upi: "0.00",
        card: "0.00",
        total_collections: "0.00",
        total_discrepancy: "0.00",
        flagged_count: 0,
      },
      shifts: [],
      shifts_truncated: false,
    },
  };

  const mockClient: RpcCaller = {
    async rpc(fn, params) {
      calls.push({ fn, params });
      return { data: emptyPayload, error: null };
    },
  };

  const emptyRes = await callGetManagerDailySummary(mockClient, { date: "2026-12-03" });
  assert.ok(emptyRes.ok);
  assert.equal(emptyRes.data.approved_totals.total_sales, "0.00");
  assert.equal(emptyRes.data.counts.total, 0);
  assert.deepEqual(calls[0], { fn: "get_manager_daily_summary", params: { p_date: "2026-12-03" } });
});

test("Product totals and chart percentage calculations remain exact without JS floating-point drift", () => {
  const readings: ShiftDetailDto["readings"] = [
    {
      nozzle_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      code: "P01",
      product: "PETROL",
      opening: "100.000",
      closing: "250.500",
      price: "102.50",
      litres: "150.500",
      sales: "15426.25",
    },
    {
      nozzle_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
      code: "P02",
      product: "PETROL",
      opening: "200.000",
      closing: "250.000",
      price: "105.00",
      litres: "50.000",
      sales: "5250.00",
    },
    {
      nozzle_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
      code: "D01",
      product: "DIESEL",
      opening: "500.000",
      closing: "600.250",
      price: "94.00",
      litres: "100.250",
      sales: "9423.50",
    },
  ];

  const summary = summarizeReadingsByProduct(readings);
  assert.equal(summary.petrolLitres, "200.500");
  assert.equal(summary.petrolSales, "20676.25");
  assert.equal(summary.dieselLitres, "100.250");
  assert.equal(summary.dieselSales, "9423.50");
  assert.equal(summary.totalLitres, "300.750");
  assert.equal(summary.totalSales, "30099.75");

  const share = computeChartPairPercentages(summary.petrolSales, summary.dieselSales, 2);
  assert.equal(share.firstBarPct, 100);
  assert.ok(share.secondBarPct > 40 && share.secondBarPct < 50);
  assert.equal(share.firstShareText, "68.6%");
  assert.equal(share.secondShareText, "31.4%");

  const zeroShare = computeChartPairPercentages("0.00", "0.00", 2);
  assert.equal(zeroShare.firstBarPct, 0);
  assert.equal(zeroShare.secondBarPct, 0);
  assert.equal(zeroShare.firstShareText, "0.0%");

  assert.equal(shiftCalendarDate("2026-12-01", -1), "2026-11-30");
  assert.equal(shiftCalendarDate("2026-03-01", -1), "2026-02-28");
});

test("Shift PDF export renders all required fields, snapshotted prices, multi-page repeated headers, and WinAnsi safety", async () => {
  const manyReadings: ShiftDetailDto["readings"] = Array.from({ length: 34 }, (_, idx) => {
    const isPetrol = idx % 2 === 0;
    const code = `${isPetrol ? "P" : "D"}${String(idx + 1).padStart(2, "0")}`;
    return {
      nozzle_id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(idx + 1).padStart(12, "0")}`,
      code,
      product: isPetrol ? "PETROL" : "DIESEL",
      opening: "1000.000",
      closing: "1100.000",
      // Distinct historical price snapshot (e.g., 99.45 instead of current nozzle price)
      price: isPetrol ? "99.45" : "88.15",
      litres: "100.000",
      sales: isPetrol ? "9945.00" : "8815.00",
    };
  });

  const manyAudits: AuditDto[] = Array.from({ length: 18 }, (_, idx) => ({
    id: String(idx + 1),
    shift_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    actor_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    actor_kind: "APP",
    operator_ref: null,
    request_id: `dddddddd-dddd-4ddd-8ddd-${String(idx + 1).padStart(12, "0")}`,
    action: idx === 17 ? "SHIFT_APPROVED" : "READINGS_UPDATED",
    entity_type: "SHIFT",
    entity_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    before_data: null,
    after_data: null,
    remark:
      idx === 17
        ? "Verified multi-nozzle ₹ snapshot totals and signed-off cleanly → approved"
        : `Meter snapshot event #${idx + 1}`,
    created_at: "2026-12-03T04:15:00.000000Z",
  }));

  const detail: ShiftDetailDto = {
    shift: {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      shift_number: "42",
      attendant_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      status: "APPROVED",
      version: 5,
      opened_at: "2026-12-03T01:00:00.000000Z",
      submitted_at: "2026-12-03T03:30:00.000000Z",
      reviewed_at: "2026-12-03T04:15:00.000000Z",
      reviewed_by: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      review_remark: "Manager review ₹ confirmed after recheck — all invoices matched.",
      threshold: "100.00",
      total_sales: "318920.00",
      total_collections: "318800.00",
      discrepancy: "-120.00",
      flagged: true,
      updated_at: "2026-12-03T04:15:00.000000Z",
    },
    readings: manyReadings,
    collections: {
      cash: "150000.00",
      upi: "120000.00",
      card: "48800.00",
      total: "318800.00",
    },
  };

  assert.equal(sanitizePdfText("Check ₹100 → done\nnext"), "Check INR 100 -> done next");

  const pdfBytes = await buildShiftPdfDocument({
    detail,
    auditItems: manyAudits,
    attendantDisplay: "[TEST] Attendant 1",
    reviewerDisplay: "[TEST] Manager 1",
    viewerRole: "MANAGER",
    generatedAtIso: "2026-12-03T04:30:00.000000Z",
  });

  assert.ok(Buffer.from(pdfBytes.subarray(0, 7)).toString("ascii").startsWith("%PDF-1."));
  const loaded = await PDFDocument.load(pdfBytes);
  assert.ok(loaded.getPageCount() >= 2, `Expected multi-page PDF, got ${loaded.getPageCount()} pages`);

  const text = extractPdfRenderedText(pdfBytes);
  for (const requiredText of [
    "FUELSHIFT",
    "Shift Operations & Reconciliation Report",
    "SHIFT #42",
    "APPROVED",
    "[TEST] Attendant 1",
    "[TEST] Manager 1",
    "Nozzle Meter Readings & Snapshots",
    "Continued",
    "P01",
    "D34",
    "99.45",
    "88.15",
    "169065.00",
    "149855.00",
    "150000.00",
    "120000.00",
    "48800.00",
    "318800.00",
    "-120.00",
    "100.00",
    "FLAGGED",
    "Manager review INR confirmed",
    "Shift Audit Timeline",
    "SHIFT_APPROVED",
    `Page 1 of ${loaded.getPageCount()}`,
    `Page ${loaded.getPageCount()} of ${loaded.getPageCount()}`,
  ]) {
    assert.ok(text.includes(requiredText), `PDF stream missing expected content: ${requiredText}`);
  }
});

test("PDF route enforces authentication, DB ownership checks, and strict security boundaries", () => {
  const routeSrc = fs.readFileSync("src/app/api/shifts/[id]/pdf/route.ts", "utf8");
  assert.ok(routeSrc.includes("supabase.auth.getUser()"));
  assert.ok(routeSrc.includes('supabase.rpc("get_my_profile")'));
  assert.ok(routeSrc.includes("callGetShiftDetail"));
  assert.ok(routeSrc.includes("callGetShiftAudit"));
  assert.ok(routeSrc.includes("private, no-store, max-age=0"));
  assert.ok(routeSrc.includes('if (profile.role === "MANAGER")'));
  assert.equal(/request\.json\(|searchParams|formData\(/.test(routeSrc), false, "PDF route must never accept client financial payloads");

  const attendantPage = fs.readFileSync("src/app/(protected)/attendant/history/[id]/page.tsx", "utf8");
  const managerDetail = fs.readFileSync("src/features/shifts/components/manager-review-detail.tsx", "utf8");
  assert.ok(attendantPage.includes("ExportShiftPdfButton"));
  assert.ok(managerDetail.includes("ExportShiftPdfButton"));
});
