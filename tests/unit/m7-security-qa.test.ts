import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { nozzlePatchSchema } from "../../src/types/contracts";

function sha256(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
}

const EXPECTED_PUBLIC_RPCS = [
  "public.get_my_profile()",
  "public.set_threshold(uuid, text)",
  "public.change_price(uuid, uuid, text)",
  "public.create_nozzle(uuid, text, public.product, text, text)",
  "public.update_nozzle(uuid, uuid, jsonb)",
  "public.open_shift(uuid)",
  "public.get_station_availability()",
  "public.get_current_shift()",
  "public.preview_meter_sales(uuid, integer, jsonb)",
  "public.preview_reconciliation(uuid, integer, jsonb, jsonb)",
  "public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)",
  "public.submit_shift(uuid, uuid, integer)",
  "public.get_manager_pending_reviews(text, integer)",
  "public.get_shift_detail(uuid)",
  "public.get_shift_audit(uuid, text, integer)",
  "public.return_shift(uuid, uuid, integer, text)",
  "public.approve_shift(uuid, uuid, integer, text)",
  "public.get_dashboard()",
  "public.get_active_nozzles(text, integer)",
  "public.get_shift_history(public.status, text, integer)",
] as const;

const EXPECTED_RLS_HELPERS = [
  "private.active_role()",
  "private.can_read_shift(uuid)",
] as const;

const EXPECTED_INTERNAL_PRIVATES = [
  "private.guard_profile_mutation()",
  "private.guard_system_settings_mutation()",
  "private.guard_nozzles_mutation()",
  "private.guard_append_only()",
  "private.parse_strict_decimal(text, integer, integer)",
  "private.nozzle_dto(public.nozzles)",
  "private.settings_dto(public.system_settings)",
  "private.guard_nozzle_lifecycle()",
  "private.guard_shifts_mutation()",
  "private.guard_shift_readings_mutation()",
  "private.guard_shift_collections_mutation()",
  "private.iso_utc(timestamptz)",
  "private.shift_summary_dto(public.shifts)",
  "private.reading_dto(public.shift_readings)",
  "private.collection_dto(public.shift_collections)",
  "private.shift_detail_dto(uuid)",
  "private.resolve_nozzle_opening(uuid)",
  "private.compute_reconciliation_summary(numeric, numeric, numeric)",
  "private.canonicalize_draft_payload(uuid, integer, jsonb, jsonb)",
  "private.evaluate_shift_draft_bundle(public.shifts, jsonb, jsonb, boolean)",
  "private.parse_positive_bigid(text)",
  "private.parse_review_remark(text)",
  "private.audit_dto(public.shift_audit_logs)",
] as const;

test("M001-M007 hashes match verified baseline and M008 enforces exact 20-RPC + 2-RLS grant boundary", () => {
  assert.equal(sha256("supabase/migrations/20261201000100_m001_foundation.sql"), "665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629");
  assert.equal(sha256("supabase/migrations/20261201000200_m002_config_and_audit.sql"), "62564612F39880BA8A636A54707076965DFDA513D2A3DD945DCA06131458CAB3");
  assert.equal(sha256("supabase/migrations/20261201000300_m003_shift_domain.sql"), "BF6234379DDC8E5C630D896F7646F8CADE076791376A07B7D80E927AC1E045C0");
  assert.equal(sha256("supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql"), "D5495E304464E84D756631BE29B1E9CD28F980BB7B4CEF7FB5DEABF848E67A0D");
  assert.equal(sha256("supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql"), "9DF43693148318051A38F4F9F8553BD3898F022332FF1ACF51C019C08A4FAE40");
  assert.equal(sha256("supabase/migrations/20261201000600_m006_manager_review_approval.sql"), "3608C809E190AB713ED2EFFED4FE069F2090F107A44A4F776A50D1F741BD4248");
  assert.equal(sha256("supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql"), "73D8877640B8C036F2499014C4FA0FE471CBC3C7294F53000800711F92DCE3B3");

  const m008 = fs.readFileSync("supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql", "utf8");
  const granted = [...m008.matchAll(/^GRANT EXECUTE ON FUNCTION ([^;]+) TO authenticated;$/gm)].map((m) => m[1]);
  assert.equal(granted.length, EXPECTED_PUBLIC_RPCS.length + EXPECTED_RLS_HELPERS.length);

  for (const sig of [...EXPECTED_PUBLIC_RPCS, ...EXPECTED_RLS_HELPERS]) {
    assert.ok(granted.includes(sig), `Expected GRANT EXECUTE TO authenticated for ${sig}`);
    assert.ok(m008.includes(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon, service_role;`));
  }

  for (const internalSig of EXPECTED_INTERNAL_PRIVATES) {
    assert.ok(!granted.includes(internalSig), `Internal private helper must never be granted: ${internalSig}`);
    assert.ok(
      m008.includes(`REVOKE ALL ON FUNCTION ${internalSig} FROM PUBLIC, anon, authenticated, service_role;`),
      `Internal private helper must be explicitly revoked from all roles: ${internalSig}`,
    );
  }
});

test("Every public RPC validates JWT sub and active_role internally before executing queries or mutations", () => {
  const migrationSources = [
    fs.readFileSync("supabase/migrations/20261201000100_m001_foundation.sql", "utf8"),
    fs.readFileSync("supabase/migrations/20261201000200_m002_config_and_audit.sql", "utf8"),
    fs.readFileSync("supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql", "utf8"),
    fs.readFileSync("supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql", "utf8"),
    fs.readFileSync("supabase/migrations/20261201000600_m006_manager_review_approval.sql", "utf8"),
    fs.readFileSync("supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql", "utf8"),
  ].join("\n");

  const publicFns = [...migrationSources.matchAll(/CREATE FUNCTION (public\.[a-z_]+)\([\s\S]*?\n\$\$;/g)];
  assert.equal(publicFns.length, 20, "Must audit all 20 public RPC definitions across M001-M007");

  for (const [fullBody, fnName] of publicFns) {
    assert.ok(fullBody.includes("SECURITY DEFINER SET search_path = ''"), `${fnName} must set empty search_path`);
    assert.ok(fullBody.includes("request.jwt.claim.sub"), `${fnName} must inspect JWT sub claim`);
    if (fnName === "public.get_my_profile") {
      assert.ok(fullBody.includes("AND is_active = true"), "get_my_profile must require active profile");
    } else {
      assert.ok(fullBody.includes("private.active_role()"), `${fnName} must validate active_role()`);
    }
  }
});

test("Phase 8 regression: nozzlePatchSchema forbids reactivation_verified unless is_active is true and reactivation UI gates confirm", () => {
  assert.equal(
    nozzlePatchSchema.safeParse({ is_active: false, reactivation_verified: true }).success,
    false,
  );
  assert.equal(
    nozzlePatchSchema.safeParse({ code: "P02", reactivation_verified: false }).success,
    false,
  );
  assert.equal(
    nozzlePatchSchema.safeParse({ is_active: true, reactivation_verified: true }).success,
    true,
  );

  const panel = fs.readFileSync("src/features/config/components/station-config-panel.tsx", "utf8");
  assert.ok(panel.includes("confirmDisabled={!reactivationDialog?.verified}"));
  assert.ok(!panel.includes("`reactivation_verified = true`"));
});
