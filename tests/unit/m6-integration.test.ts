import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  callChangePrice,
  callCreateNozzle,
  callSetThreshold,
  callUpdateNozzle,
} from "../../src/lib/rpc/station-config";
import {
  callGetDashboard,
  callGetShiftHistory,
  loadAllAttendantNozzles,
  loadAllManagerNozzles,
} from "../../src/lib/rpc/station-reads";
import { classifyDiscrepancy, discrepancyLabel } from "../../src/lib/shifts/presentation";
import { type RpcCaller } from "../../src/lib/rpc/envelope";

function sha256(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
}

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

test("M001-M006 migrations match verified baselines and M007 read RPCs keep owner isolation with zero premature grants", () => {
  assert.equal(sha256("supabase/migrations/20261201000100_m001_foundation.sql"), "665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629");
  assert.equal(sha256("supabase/migrations/20261201000200_m002_config_and_audit.sql"), "72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610");
  assert.equal(sha256("supabase/migrations/20261201000300_m003_shift_domain.sql"), "845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52");
  assert.equal(sha256("supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql"), "8D009F460ADF6477B3F35C0093978A4C52D3E3A64270D34931EB47C2CE3803F9");
  assert.equal(sha256("supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql"), "86D33F3E6358631987C427E639AB89EA5A0ED01B34D5FAFFF2E1BAEF2FC2CBC9");
  assert.equal(sha256("supabase/migrations/20261201000600_m006_manager_review_approval.sql"), "B1559AAB45571465A479A88ABD24460319774C041A808798E96B7AE66080EA0F");

  const m007 = fs.readFileSync("supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql", "utf8");
  assert.ok(!m007.includes("auth.uid"));
  assert.ok(m007.includes("SECURITY DEFINER SET search_path = ''"));
  assert.ok(!/GRANT EXECUTE ON FUNCTION/i.test(m007), "M007 must not grant premature EXECUTE privileges");
});

test("Authentication boundaries, server actions, and frontend code enforce role gates and prohibit direct table writes or service secrets", () => {
  const proxySrc = fs.readFileSync("src/proxy.ts", "utf8");
  assert.ok(proxySrc.includes('"/attendant/:path*"'));
  assert.ok(proxySrc.includes('"/manager/:path*"'));
  assert.ok(proxySrc.includes('"/unauthorized"'));
  assert.ok(proxySrc.includes("private, no-store, max-age=0"));

  const sessionSrc = fs.readFileSync("src/lib/auth/session.ts", "utf8");
  assert.ok(sessionSrc.includes('redirect("/login")'));
  assert.ok(sessionSrc.includes('redirect("/unauthorized")'));

  const srcFiles = collectFiles("src");
  for (const filePath of srcFiles) {
    const content = fs.readFileSync(filePath, "utf8");
    assert.ok(!/SUPABASE_SERVICE_ROLE|service_role/i.test(content), `No service_role allowed in ${filePath}`);
    assert.ok(!/\.from\([^)]+\)\.(insert|update|delete|upsert)\(/i.test(content), `No direct table mutation allowed in ${filePath}`);
    assert.ok(!filePath.endsWith("actions.ts") || content.includes('"use server"'), `${filePath} must declare use server`);
  }

  // Verify attendant routes enforce requireRole("ATTENDANT") and manager routes enforce requireRole("MANAGER")
  for (const filePath of collectFiles("src/app/(protected)/attendant").filter((file) => /(?:page|layout)\.tsx$/.test(file))) {
    const content = fs.readFileSync(filePath, "utf8");
    assert.ok(content.includes('requireRole("ATTENDANT")'), `${filePath} missing ATTENDANT role gate`);
  }
  for (const filePath of collectFiles("src/app/(protected)/manager").filter((file) => /(?:page|layout)\.tsx$/.test(file))) {
    const content = fs.readFileSync(filePath, "utf8");
    assert.ok(content.includes('requireRole("MANAGER")'), `${filePath} missing MANAGER role gate`);
  }

  // Verify config actions require MANAGER
  const configActions = fs.readFileSync("src/features/config/actions.ts", "utf8");
  assert.equal((configActions.match(/requireRole\("MANAGER"\)/g) ?? []).length, 5);
  assert.ok(!configActions.includes('requireRole("ATTENDANT")'));
});

test("Presentation discrepancy classifier uses server strings without JS financial arithmetic", () => {
  assert.equal(classifyDiscrepancy(null), "PENDING");
  assert.equal(classifyDiscrepancy("0.00"), "EXACT");
  assert.equal(classifyDiscrepancy("-0.00"), "EXACT");
  assert.equal(classifyDiscrepancy("-155.00"), "SHORTAGE");
  assert.equal(classifyDiscrepancy("50.01"), "EXCESS");
  assert.equal(discrepancyLabel("SHORTAGE", true), "Shortage (Flagged above threshold)");
  assert.equal(discrepancyLabel("EXCESS", false), "Excess (Within threshold)");
  assert.equal(discrepancyLabel("EXACT", false), "Exact reconciliation");

  const presSrc = fs.readFileSync("src/lib/shifts/presentation.ts", "utf8");
  assert.ok(!/\bNumber\(|parseFloat\(/.test(presSrc), "No JS floating-point parsing in presentation helpers");
});

test("MOCKED INTEGRATION: station config RPC wrappers validate decimals/patches and map server responses safely", async () => {
  const calls: Array<{ fn: string; params: unknown }> = [];
  const nozzleId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const reqId = "10000000-0000-4000-8000-000000000001";
  const sampleNozzle = {
    id: nozzleId,
    code: "P01",
    product: "PETROL",
    price_per_litre: "102.50",
    initial_reading: "12500.000",
    is_active: true,
    created_by: "33333333-3333-4333-8333-333333333333",
    created_at: "2026-12-01T08:00:00.000000Z",
    updated_at: "2026-12-01T08:00:00.000000Z",
  };
  const sampleSettings = {
    id: 1,
    discrepancy_threshold: "100.00",
    updated_by: "33333333-3333-4333-8333-333333333333",
    updated_at: "2026-12-01T08:00:00.000000Z",
  };

  const mockClient: RpcCaller = {
    async rpc(fn, params) {
      calls.push({ fn, params });
      if (fn === "set_threshold") {
        return { data: { ok: true, data: sampleSettings }, error: null };
      }
      return { data: { ok: true, data: sampleNozzle }, error: null };
    },
  };

  // Client-side validation rejects invalid inputs before reaching Supabase
  const badThreshold = await callSetThreshold(mockClient, reqId, "-5.00");
  assert.equal(badThreshold.ok, false);
  const badPrice = await callChangePrice(mockClient, reqId, nozzleId, "0.00");
  assert.equal(badPrice.ok, false);
  const attestationOnly = await callUpdateNozzle(mockClient, reqId, nozzleId, {
    reactivation_verified: true,
  } as unknown as Parameters<typeof callUpdateNozzle>[3]);
  assert.equal(attestationOnly.ok, false);
  assert.equal(calls.length, 0);

  // Valid calls dispatch and parse canonical DTOs
  const tRes = await callSetThreshold(mockClient, reqId, "100.00");
  assert.equal(tRes.ok, true);
  const pRes = await callChangePrice(mockClient, reqId, nozzleId, "102.50");
  assert.equal(pRes.ok, true);
  const cRes = await callCreateNozzle(mockClient, reqId, {
    code: " p01 ",
    product: "PETROL",
    price_text: "102.50",
    initial_text: "12500.000",
  });
  assert.equal(cRes.ok, true);
  assert.equal((calls[2].params as { p_code: string }).p_code, "P01");
  const uRes = await callUpdateNozzle(mockClient, reqId, nozzleId, {
    is_active: true,
    reactivation_verified: true,
  });
  assert.equal(uRes.ok, true);

  // Permission refusal (42501 / withheld EXECUTE grant) fails closed as SAFE_FALLBACK_ERROR
  const ungrantedClient: RpcCaller = {
    async rpc() {
      return { data: null, error: { message: "permission denied for function set_threshold" } };
    },
  };
  const denied = await callSetThreshold(ungrantedClient, reqId, "100.00");
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.code, "INTERNAL");
    assert.ok(!denied.message.includes("set_threshold"), "Must not expose raw PostgreSQL error detail");
  }
});

test("MOCKED INTEGRATION: dashboard, keyset paginated nozzle lists, and shift history wrappers enforce DTO shapes", async () => {
  const sampleShift = {
    id: "00000000-0000-4000-8000-000000000099",
    shift_number: "12",
    attendant_id: "11111111-1111-4111-8111-111111111111",
    status: "SUBMITTED",
    version: 3,
    opened_at: "2026-12-01T08:00:00.000000Z",
    submitted_at: "2026-12-01T16:00:00.000000Z",
    reviewed_at: null,
    reviewed_by: null,
    review_remark: null,
    threshold: "100.00",
    total_sales: "26655.00",
    total_collections: "26500.00",
    discrepancy: "-155.00",
    flagged: true,
    updated_at: "2026-12-01T16:00:00.000000Z",
  };
  let nozzlePage = 0;

  const mockClient: RpcCaller = {
    async rpc(fn, params) {
      if (fn === "get_dashboard") {
        return {
          data: {
            ok: true,
            data: {
              role: "MANAGER",
              current_shift: sampleShift,
              pending_count: 1,
              active_nozzle_count: 2,
              settings: {
                id: 1,
                discrepancy_threshold: "100.00",
                updated_by: null,
                updated_at: "2026-12-01T08:00:00.000000Z",
              },
            },
          },
          error: null,
        };
      }
      if (fn === "get_active_nozzles") {
        const cursor = (params as { p_after_code?: string | null })?.p_after_code;
        if (!cursor) {
          nozzlePage = 1;
          return {
            data: {
              ok: true,
              data: {
                items: [
                  {
                    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                    code: "D01",
                    product: "DIESEL",
                    price_per_litre: "94.00",
                    initial_reading: "0.000",
                    is_active: true,
                    created_by: "33333333-3333-4333-8333-333333333333",
                    created_at: "2026-12-01T08:00:00.000000Z",
                    updated_at: "2026-12-01T08:00:00.000000Z",
                  },
                ],
                next_cursor: "D01",
              },
            },
            error: null,
          };
        }
        nozzlePage = 2;
        return {
          data: {
            ok: true,
            data: {
              items: [
                {
                  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                  code: "P01",
                  product: "PETROL",
                  price_per_litre: "102.50",
                  initial_reading: "0.000",
                  is_active: false,
                  created_by: "33333333-3333-4333-8333-333333333333",
                  created_at: "2026-12-01T08:00:00.000000Z",
                  updated_at: "2026-12-01T08:00:00.000000Z",
                },
              ],
              next_cursor: null,
            },
          },
          error: null,
        };
      }
      return {
        data: { ok: true, data: { items: [sampleShift], next_cursor: null } },
        error: null,
      };
    },
  };

  const dash = await callGetDashboard(mockClient);
  assert.equal(dash.ok, true);
  if (dash.ok && dash.data.role === "MANAGER") {
    assert.equal(dash.data.pending_count, 1);
    assert.equal(dash.data.settings.discrepancy_threshold, "100.00");
  }

  const allMgrNozzles = await loadAllManagerNozzles(mockClient);
  assert.equal(allMgrNozzles.ok, true);
  assert.equal(nozzlePage, 2);
  if (allMgrNozzles.ok) {
    assert.equal(allMgrNozzles.data.length, 2);
    assert.equal(allMgrNozzles.data[1].is_active, false);
  }

  // Attendant nozzle loader strictly rejects manager-extra fields like initial_reading/is_active
  const strictAttendantNozzleCheck = await loadAllAttendantNozzles(mockClient);
  assert.equal(strictAttendantNozzleCheck.ok, false);

  const histInvalid = await callGetShiftHistory(mockClient, {
    limit: null as unknown as number,
  });
  assert.equal(histInvalid.ok, false);
  const histOk = await callGetShiftHistory(mockClient, { status: "SUBMITTED", limit: 20 });
  assert.equal(histOk.ok, true);
});
