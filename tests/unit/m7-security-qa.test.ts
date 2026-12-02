import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { nozzlePatchSchema } from "../../src/types/contracts";
import {
  ACCOUNT_KIND_TEST_ONLY,
  assertIsTestOnlyAuthUser,
  assertNoClientSecretExposure,
  authAdminFetchJson,
  formatSafeError,
  generateUniquePassword,
  getNormalizedTestAccounts,
  normalizeEmail,
  TEST_NAME_PREFIX,
  validateOperatorRef,
  validateProjectTarget,
} from "../../scripts/lib/test-accounts-admin.mjs";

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
  assert.equal(sha256("supabase/migrations/20261201000200_m002_config_and_audit.sql"), "72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610");
  assert.equal(sha256("supabase/migrations/20261201000300_m003_shift_domain.sql"), "845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52");
  assert.equal(sha256("supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql"), "8D009F460ADF6477B3F35C0093978A4C52D3E3A64270D34931EB47C2CE3803F9");
  assert.equal(sha256("supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql"), "86D33F3E6358631987C427E639AB89EA5A0ED01B34D5FAFFF2E1BAEF2FC2CBC9");
  assert.equal(sha256("supabase/migrations/20261201000600_m006_manager_review_approval.sql"), "B1559AAB45571465A479A88ABD24460319774C041A808798E96B7AE66080EA0F");
  assert.equal(sha256("supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql"), "142C3BD2FE86F820CE0026812BF78A341B1D22538548FD638BA419B3F1FB26CB");
  assert.equal(sha256("supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql"), "06F035A6D2405523E08245D0F1B19002D45C3360C57D67E4FB130322B4BB7F6B");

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

test("Corrective regression: all migrations reject uppercase 'PUBLIC' role literals in has_*_privilege() and assert lowercase 'public'", () => {
  const migrationExpectations: Array<[string, number]> = [
    ["supabase/migrations/20261201000100_m001_foundation.sql", 0],
    ["supabase/migrations/20261201000200_m002_config_and_audit.sql", 4],
    ["supabase/migrations/20261201000300_m003_shift_domain.sql", 0],
    ["supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql", 3],
    ["supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql", 4],
    ["supabase/migrations/20261201000600_m006_manager_review_approval.sql", 5],
    ["supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql", 3],
    ["supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql", 3],
  ];

  const badRoleLiteralPattern = /pg_catalog\.has_(?:function|table|schema)_privilege\(\s*'(?:PUBLIC|ANON|AUTHENTICATED|SERVICE_ROLE)'/;
  for (const [filePath, expectedLowercaseCount] of migrationExpectations) {
    const sql = fs.readFileSync(filePath, "utf8");
    assert.equal(badRoleLiteralPattern.test(sql), false, `${filePath} must not pass uppercase pseudo-role string literals`);
    const matches = sql.match(/pg_catalog\.has_function_privilege\('public',/g) ?? [];
    assert.equal(matches.length, expectedLowercaseCount, `${filePath} lowercase public count mismatch`);
  }
});

test("M008 scoped role-switch preconditions, restoration, rollback atomicity, and app-role isolation invariants", () => {
  const m008 = fs.readFileSync("supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql", "utf8");
  const sqlNoComments = m008.replace(/^--.*$/gm, "");

  // Transaction boundary must stay implicit (single CLI transaction guarantees full rollback on any failure)
  assert.equal(
    /^\s*(?:BEGIN(?:\s+(?:WORK|TRANSACTION))?\s*;|START\s+TRANSACTION\b|COMMIT\b|ROLLBACK\b)/im.test(sqlNoComments),
    false,
    "M008 must rely on single implicit CLI transaction",
  );

  // Preconditions validate postgres session, supabase_admin M001 row, and owner = fuelshift_rpc_owner on all 45 functions
  assert.ok(m008.includes("current_user <> 'postgres' OR session_user <> 'postgres'"));
  assert.ok(m008.includes("M008 precondition failed: unexpected fuelshift_rpc_owner membership or isolation state"));
  assert.ok(m008.includes("M008 precondition failed: expected owner fuelshift_rpc_owner for %"));

  // Scoped switch ordering: temp GRANT -> SET ROLE -> active role check -> ACL statements -> RESET ROLE -> REVOKE temp
  const grantTemp = m008.indexOf("GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;");
  const setRole = m008.indexOf("SET ROLE fuelshift_rpc_owner;");
  const activeRoleCheck = m008.indexOf("current_user <> 'fuelshift_rpc_owner'");
  const firstAcl = m008.indexOf("REVOKE ALL ON FUNCTION ");
  const lastAcl = m008.lastIndexOf("GRANT EXECUTE ON FUNCTION ");
  const resetRole = m008.indexOf("RESET ROLE;");
  const revokeTemp = m008.indexOf("REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;");
  const postResetCheck = m008.indexOf("M008 failed to restore role to postgres");

  assert.ok(grantTemp > 0 && setRole > grantTemp && activeRoleCheck > setRole);
  assert.ok(firstAcl > activeRoleCheck && lastAcl > firstAcl);
  assert.ok(resetRole > lastAcl && revokeTemp > resetRole && postResetCheck > revokeTemp);

  // Never grant fuelshift_rpc_owner to app roles or revoke supabase_admin's row
  assert.equal(/GRANT\s+fuelshift_rpc_owner\s+TO\s+(?:PUBLIC|anon|authenticated|service_role)\b/i.test(sqlNoComments), false);
  assert.equal(/REVOKE\s+fuelshift_rpc_owner\s+FROM\s+postgres\s*;/i.test(sqlNoComments), false);

  // Verify exact post-reset assertions across all 45 routines (public, anon, service_role, search_path)
  assert.equal((m008.match(/pg_catalog\.has_function_privilege\('service_role',/g) ?? []).length, 3);
  assert.equal((m008.match(/'search_path=""' = ANY \(p\.proconfig\)/g) ?? []).length, 3);
  assert.ok(m008.includes("m.admin_option IS TRUE"));
  assert.ok(m008.includes("m.set_option IS FALSE"));
  assert.ok(m008.includes("m.inherit_option IS FALSE"));
});

test("Runtime SQL defect regression: migrations reject pg_catalog.coalesce and keyword alias types like pg_catalog.bigint", () => {
  const migrations = [
    "supabase/migrations/20261201000100_m001_foundation.sql",
    "supabase/migrations/20261201000200_m002_config_and_audit.sql",
    "supabase/migrations/20261201000300_m003_shift_domain.sql",
    "supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql",
    "supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql",
    "supabase/migrations/20261201000600_m006_manager_review_approval.sql",
    "supabase/migrations/20261201000700_m007_dashboard_nozzles_history_reads.sql",
    "supabase/migrations/20261201000800_m008_authenticated_rpc_grants.sql",
  ];

  const badCatalogPattern = /\bpg_catalog\.(?:coalesce|nullif|greatest|least|bigint|smallint|integer|int|boolean)\b/i;
  for (const filePath of migrations) {
    const sql = fs.readFileSync(filePath, "utf8").replace(/^--.*$/gm, "");
    assert.equal(badCatalogPattern.test(sql), false, `${filePath} must not schema-qualify SQL keywords or parser alias types`);
  }

  const m006 = fs.readFileSync("supabase/migrations/20261201000600_m006_manager_review_approval.sql", "utf8");
  assert.ok(m006.includes("RETURN p_raw::pg_catalog.int8;"));
});

test("Local QA Supabase config gate stays disabled by default and in production builds", async () => {
  const { getPublicConfig, PROJECT_URL } = await import("../../src/lib/supabase/config");
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const prevAllow = process.env.NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA;
  const env = process.env as Record<string, string | undefined>;
  const prevNodeEnv = env.NODE_ENV;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_local_test";
    delete process.env.NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA;
    env.NODE_ENV = "test";
    assert.equal(getPublicConfig(), null);

    process.env.NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA = "1";
    env.NODE_ENV = "production";
    assert.equal(getPublicConfig(), null);

    env.NODE_ENV = "development";
    assert.deepEqual(getPublicConfig(), {
      url: "http://127.0.0.1:54321",
      key: "sb_publishable_local_test",
    });

    process.env.NEXT_PUBLIC_SUPABASE_URL = PROJECT_URL;
    env.NODE_ENV = "production";
    assert.deepEqual(getPublicConfig(), {
      url: PROJECT_URL,
      key: "sb_publishable_local_test",
    });
  } finally {
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = prevKey;
    process.env.NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA = prevAllow;
    env.NODE_ENV = prevNodeEnv;
  }
});

test("TEST_ONLY provisioning manifest normalizes all 5 emails to lowercase with strict roles and markers", () => {
  const normalized = getNormalizedTestAccounts();
  assert.deepEqual(
    normalized.map((a) => [a.normalizedEmail, a.role, a.fullName]),
    [
      ["manager1@example.com", "MANAGER", "[TEST] Manager 1"],
      ["manager2@example.com", "MANAGER", "[TEST] Manager 2"],
      ["attendant1@example.com", "ATTENDANT", "[TEST] Attendant 1"],
      ["attendant2@example.com", "ATTENDANT", "[TEST] Attendant 2"],
      ["attendant3@example.com", "ATTENDANT", "[TEST] Attendant 3"],
    ],
  );
  assert.equal(normalizeEmail("  Attendant1@Example.COM "), "attendant1@example.com");
  for (const acc of normalized) {
    assert.ok(acc.fullName.startsWith(TEST_NAME_PREFIX));
  }
});

test("TEST_ONLY admin guards reject non-test accounts, mismatched refs, bad operators, weak passwords, and client secret leaks", () => {
  assert.throws(
    () =>
      assertIsTestOnlyAuthUser(
        { id: "11111111-1111-4111-8111-111111111111", email: "manager1@example.com", app_metadata: {} },
        "manager1@example.com",
      ),
    /Refusing to overwrite a non-test account/,
  );

  assert.doesNotThrow(() =>
    assertIsTestOnlyAuthUser(
      {
        id: "11111111-1111-4111-8111-111111111111",
        email: "Attendant1@example.com",
        app_metadata: { account_kind: ACCOUNT_KIND_TEST_ONLY },
      },
      "attendant1@example.com",
    ),
  );

  assert.throws(
    () =>
      validateProjectTarget({
        supabaseUrl: "https://myejcmouwulpsmwvbbcz.supabase.co",
        confirmProject: "wrongref",
        workdir: "tmp/local-supabase",
        remoteDb: "",
        allowHostedTestAccounts: true,
      }),
    /Project confirmation mismatch/,
  );

  assert.throws(
    () =>
      validateProjectTarget({
        supabaseUrl: "https://myejcmouwulpsmwvbbcz.supabase.co",
        confirmProject: "myejcmouwulpsmwvbbcz",
        workdir: "tmp/local-supabase",
        remoteDb: "",
        allowHostedTestAccounts: false,
      }),
    /allow-hosted-test-accounts/,
  );

  assert.throws(
    () =>
      validateProjectTarget({
        supabaseUrl: "https://myejcmouwulpsmwvbbcz.supabase.co",
        confirmProject: "myejcmouwulpsmwvbbcz",
        workdir: "tmp/local-supabase",
        remoteDb: "postgresql://postgres:secret@host:5432/postgres",
        allowHostedTestAccounts: true,
      }),
    /Do not embed DB passwords/,
  );

  assert.deepEqual(
    validateProjectTarget({
      supabaseUrl: "http://127.0.0.1:54321",
      confirmProject: "local-supabase",
      workdir: "tmp/local-supabase",
      remoteDb: "",
      allowHostedTestAccounts: false,
    }),
    { mode: "local", projectRef: "local-supabase", supabaseUrl: "http://127.0.0.1:54321" },
  );

  assert.throws(() => validateOperatorRef("   "), /--operator/);
  assert.throws(() => validateOperatorRef("op\nline2"), /--operator/);
  assert.equal(validateOperatorRef("  qa-operator  "), "qa-operator");

  assert.throws(
    () =>
      assertNoClientSecretExposure({
        NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "exposed",
        SUPABASE_SERVICE_ROLE_KEY: "secret",
      }),
    /SECURITY VIOLATION/,
  );
  assert.throws(() => assertNoClientSecretExposure({}), /SUPABASE_SERVICE_ROLE_KEY/);

  const generated = new Set<string>();
  for (let i = 0; i < 5; i += 1) {
    const pw = generateUniquePassword(24);
    assert.equal(pw.length, 24);
    assert.ok(/[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9]/.test(pw) && /[^A-Za-z0-9]/.test(pw));
    generated.add(pw);
  }
  assert.equal(generated.size, 5, "Each generated password must be unique");
  assert.throws(() => generateUniquePassword(12), />= 20/);
});

test("Provisioning and deactivation scripts suppress outbound emails, remove shared passwords, audit atomically, ban logins, and never couple to src/", () => {
  const adminLib = fs.readFileSync("scripts/lib/test-accounts-admin.mjs", "utf8");
  const prov = fs.readFileSync("scripts/provision-test-accounts.mjs", "utf8");
  const deact = fs.readFileSync("scripts/deactivate-test-accounts.mjs", "utf8");
  const allScripts = `${adminLib}\n${prov}\n${deact}`;

  for (const forbidden of [
    "inviteUserByEmail",
    "resetPasswordForEmail",
    "auth.signUp",
    "generateLink",
    "FUELSHIFT_TEST_ACCOUNT_PASSWORD",
    "Math.random",
  ]) {
    assert.equal(allScripts.includes(forbidden), false, `Forbidden pattern in provisioning scripts: ${forbidden}`);
  }
  assert.ok(adminLib.includes("crypto.randomInt"));
  assert.ok(adminLib.includes("email_confirm: true"));
  assert.ok(adminLib.includes("delete safePatch.email"));
  assert.ok(prov.includes("authAction = 'EXISTING_UNCHANGED'"));
  assert.ok(prov.includes("Refusing to rotate password for deactivated/banned TEST_ONLY user"));
  assert.ok(prov.includes("SECURITY WARNING — ONE-TIME TEST_ONLY CREDENTIALS (DISPLAYED ONCE)"));
  assert.ok(prov.includes("'PROFILE_PROVISIONED'::public.audit_action"));
  assert.ok(prov.includes("ON CONFLICT (request_id, action, entity_id)"));
  assert.ok(deact.includes("'PROFILE_DEACTIVATED'::public.audit_action"));
  assert.ok(deact.includes("ban_duration: '876000h'"));

  const srcFiles: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) srcFiles.push(full);
    }
  }
  walk("src");
  for (const file of srcFiles) {
    const content = fs.readFileSync(file, "utf8");
    for (const forbiddenRef of [
      "provision-test-accounts",
      "deactivate-test-accounts",
      "test-accounts-admin",
      "SUPABASE_SERVICE_ROLE_KEY",
      "FUELSHIFT_TEST_ACCOUNT_PASSWORD",
    ]) {
      assert.equal(content.includes(forbiddenRef), false, `${file} must not reference ${forbiddenRef}`);
    }
  }
});

test("Admin HTTP/transport error formatter exposes cause and HTTP 400 body while redacting secrets", async () => {
  assert.throws(
    () => assertNoClientSecretExposure({ SUPABASE_SERVICE_ROLE_KEY: '"quoted-secret"' }),
    /surrounding quotes/,
  );
  assert.throws(
    () => assertNoClientSecretExposure({ SUPABASE_SERVICE_ROLE_KEY: "line1\nline2" }),
    /invalid whitespace/,
  );

  const rootCause = Object.assign(new Error("connect timeout"), {
    code: "UND_ERR_CONNECT_TIMEOUT",
    address: "104.18.38.10",
    port: 443,
    stderr: "postgresql://postgres:dbSecretPass@db.host:5432/postgres password=OneTimeGenPass!99 pgpassword=AnotherSecret sb_secret_abc123XYZ",
  });
  const topErr = new TypeError("fetch failed Bearer supersecretvalue eyJhbGciOiJIUzI1NiJ9.eyJzIjozfQ.sig", {
    cause: rootCause,
  });
  const formatted = formatSafeError(topErr);
  assert.ok(formatted.includes("UND_ERR_CONNECT_TIMEOUT"));
  assert.ok(formatted.includes("104.18.38.10"));
  for (const leaked of [
    "supersecretvalue",
    "eyJhbGci",
    "dbSecretPass",
    "OneTimeGenPass!99",
    "AnotherSecret",
    "sb_secret_abc123XYZ",
  ]) {
    assert.equal(formatted.includes(leaked), false, `Formatted error leaked sensitive token: ${leaked}`);
  }
  assert.ok(formatted.includes("Bearer [REDACTED]"));
  assert.ok(formatted.includes("[REDACTED_JWT]"));
  assert.ok(formatted.includes("postgresql://postgres:[REDACTED]@db.host:5432/postgres"));
  assert.ok(formatted.includes("password=[REDACTED]"));
  assert.ok(formatted.includes("pgpassword=[REDACTED]"));
  assert.ok(formatted.includes("[REDACTED_KEY]"));

  await assert.rejects(
    () =>
      authAdminFetchJson({
        url: "https://myejcmouwulpsmwvbbcz.supabase.co/auth/v1/admin/users?page=1&per_page=100",
        method: "GET",
        serviceRoleKey: "secret-key-not-logged",
        label: "Failed listing Auth users",
        fetchImpl: async () =>
          new Response(JSON.stringify({ code: 400, error_code: "validation_failed", msg: "Bad query" }), {
            status: 400,
            headers: { "cf-ray": "abc123-SIN" },
          }),
      }),
    (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      assert.ok(msg.includes("HTTP 400"));
      assert.ok(msg.includes("cf-ray=abc123-SIN"));
      assert.ok(msg.includes("validation_failed"));
      assert.equal(msg.includes("secret-key-not-logged"), false);
      return true;
    },
  );
});
