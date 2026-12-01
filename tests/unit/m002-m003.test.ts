import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";

const m001 = fs.readFileSync("supabase/migrations/20261201000100_m001_foundation.sql", "utf8");
const m002 = fs.readFileSync("supabase/migrations/20261201000200_m002_config_and_audit.sql", "utf8");
const m003 = fs.readFileSync("supabase/migrations/20261201000300_m003_shift_domain.sql", "utf8");

test("M001 migration remains unmodified at verified production hash", () => {
  const hash = crypto.createHash("sha256").update(m001).digest("hex").toUpperCase();
  assert.equal(hash, "665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629");
});

test("M002 defines required enums, singleton settings, nozzles, audit log, and private ledger", () => {
  assert.ok(m002.includes("CREATE TYPE public.product AS ENUM ('PETROL', 'DIESEL');"));
  assert.ok(m002.includes("CREATE TYPE public.status AS ENUM ('OPEN', 'SUBMITTED', 'RETURNED', 'APPROVED');"));
  assert.ok(m002.includes("CREATE TYPE public.audit_actor_kind AS ENUM ('APP', 'ADMIN');"));
  assert.ok(m002.includes("CREATE TYPE public.audit_entity_type AS ENUM ('SHIFT', 'NOZZLE', 'SETTINGS', 'PROFILE');"));
  assert.ok(m002.includes("VALUES (1, 100.00, NULL);"));
  assert.ok(m002.includes("CREATE TABLE public.nozzles"));
  assert.ok(m002.includes("CREATE TABLE public.shift_audit_logs"));
  assert.ok(m002.includes("CREATE TABLE private.mutation_requests"));
  assert.ok(m002.includes("BEFORE TRUNCATE ON public.shift_audit_logs"));
  assert.ok(m002.includes("BEFORE TRUNCATE ON private.mutation_requests"));
  assert.ok(!m002.includes("auth.uid"));
  assert.equal((m002.match(/SET search_path = ''/g) ?? []).length, 10);
});

test("M003 defines shifts, readings, collections, generated exact decimals, partial index, and guards", () => {
  assert.ok(m003.includes("CREATE TABLE public.shifts"));
  assert.ok(m003.includes("CREATE TABLE public.shift_readings"));
  assert.ok(m003.includes("CREATE TABLE public.shift_collections"));
  assert.ok(m003.includes("CREATE UNIQUE INDEX uq_shifts_one_unresolved"));
  assert.ok(m003.includes("litres_sold numeric(14,3) GENERATED ALWAYS AS (closing_reading - opening_reading) STORED"));
  assert.ok(m003.includes("pg_catalog.round((closing_reading - opening_reading) * price_snapshot, 2)"));
  assert.ok(m003.includes("total_collection numeric(20,2) GENERATED ALWAYS AS (cash + upi + card) STORED"));
  assert.ok(m003.includes("ADD CONSTRAINT fk_shift_audit_logs_shift"));
  assert.ok(!m003.includes("auth.uid"));
  assert.equal((m003.match(/SET search_path = ''/g) ?? []).length, 5);
});

test("M002 and M003 do not prematurely expose business mutation RPCs or direct writes", () => {
  for (const sql of [m002, m003]) {
    assert.ok(!/\bGRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE|ALL)\b[^;]*\bTO\s+(?:PUBLIC|anon|authenticated|service_role)\b/i.test(sql));
  }
  for (const fn of ["set_threshold", "change_price", "create_nozzle", "update_nozzle"]) {
    assert.ok(!m002.includes(`public.${fn}(`) || !new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${fn}\\b`).test(m002));
  }
  for (const rpc of ["open_shift", "save_shift_draft", "submit_shift", "return_shift", "approve_shift", "preview_meter_sales", "preview_reconciliation"]) {
    assert.ok(!m003.includes(`CREATE FUNCTION public.${rpc}`));
  }
});
