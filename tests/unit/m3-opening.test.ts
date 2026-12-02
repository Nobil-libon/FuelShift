import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import {
  callGetCurrentShift,
  callGetStationAvailability,
  callOpenShift,
} from "../../src/lib/rpc/shift-opening";
import {
  availabilitySchema,
  currentShiftSchema,
  shiftDetailSchema,
} from "../../src/types/contracts";

const m001 = fs.readFileSync("supabase/migrations/20261201000100_m001_foundation.sql", "utf8");
const m002 = fs.readFileSync("supabase/migrations/20261201000200_m002_config_and_audit.sql", "utf8");
const m003 = fs.readFileSync("supabase/migrations/20261201000300_m003_shift_domain.sql", "utf8");
const m004 = fs.readFileSync("supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql", "utf8");

const sha256 = (text: string) =>
  crypto.createHash("sha256").update(text).digest("hex").toUpperCase();

test("M001, M002, and M003 migrations match verified baselines", () => {
  assert.equal(sha256(m001), "665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629");
  assert.equal(sha256(m002), "72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610");
  assert.equal(sha256(m003), "845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52");
});

test("M004 opening migration enforces baseline continuity, security, and no premature grants", () => {
  assert.ok(m004.includes("AND s.status = 'APPROVED'::public.status"));
  assert.ok(m004.includes("ORDER BY s.shift_number DESC"));
  assert.ok(m004.includes("OPEN|INTEGRITY_ERROR|Approved shift history is missing closing reading"));
  assert.ok(m004.includes("OPEN|NO_ACTIVE_NOZZLES|At least one active nozzle is required to open a shift"));
  assert.ok(m004.includes("OPEN|SHIFT_EXISTS|An unresolved shift already exists"));
  assert.ok(m004.includes("OPEN|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters"));
  assert.ok(m004.includes("'SHIFT_OPENED'::public.audit_action"));
  assert.ok(m004.includes("INSERT INTO private.mutation_requests"));
  assert.ok(!m004.includes("auth.uid"));
  assert.ok(!/GRANT\s+EXECUTE\s+ON\s+FUNCTION/i.test(m004));
});

// Pure contract & state-machine simulation for M3 opening/baseline/concurrency rules.
// NOTE: This validates TypeScript contracts and local state-machine logic; live PostgreSQL
// execution remains unverified without Docker or a disposable database.
type Role = "ATTENDANT" | "MANAGER";
type Status = "OPEN" | "SUBMITTED" | "RETURNED" | "APPROVED";

interface SimNozzle {
  id: string;
  code: string;
  product: "PETROL" | "DIESEL";
  price: string;
  initial: string;
  isActive: boolean;
}

interface SimShift {
  id: string;
  shiftNumber: number;
  attendantId: string;
  status: Status;
  threshold: string;
  readings: Array<{
    nozzleId: string;
    code: string;
    product: "PETROL" | "DIESEL";
    opening: string;
    closing: string | null;
    price: string;
  }>;
}

function createSimStation() {
  const profiles = new Map<string, { role: Role; isActive: boolean }>([
    ["att-1", { role: "ATTENDANT", isActive: true }],
    ["att-2", { role: "ATTENDANT", isActive: true }],
    ["att-inactive", { role: "ATTENDANT", isActive: false }],
    ["mgr-1", { role: "MANAGER", isActive: true }],
  ]);
  const nozzles: SimNozzle[] = [];
  const shifts: SimShift[] = [];
  const auditLogs: Array<{ action: string; requestId: string; actorId: string; shiftId: string }> = [];
  const ledger = new Map<string, { operation: string; canonical: string; response: unknown }>();
  let settingsPresent = true;
  let threshold = "100.00";
  let nextShiftNum = 1;
  let injectFaultOnAudit = false;

  const resolveOpening = (nozzleId: string): string => {
    const approved = [...shifts]
      .filter((s) => s.status === "APPROVED")
      .sort((a, b) => b.shiftNumber - a.shiftNumber);
    for (const s of approved) {
      const r = s.readings.find((item) => item.nozzleId === nozzleId);
      if (r) {
        if (r.closing === null) throw new Error("INTEGRITY_ERROR");
        return r.closing;
      }
    }
    const nozzle = nozzles.find((n) => n.id === nozzleId);
    if (!nozzle) throw new Error("INTEGRITY_ERROR");
    return nozzle.initial;
  };

  const openShift = (actorId: string | null, requestId: string) => {
    if (!actorId) return { ok: false, code: "UNAUTHENTICATED" };
    if (!settingsPresent) return { ok: false, code: "CONFIG_MISSING" };
    const profile = profiles.get(actorId);
    if (!profile || !profile.isActive || profile.role !== "ATTENDANT") {
      return { ok: false, code: "FORBIDDEN" };
    }
    if (!requestId || requestId === "00000000-0000-0000-0000-000000000000") {
      return { ok: false, code: "INVALID_INPUT" };
    }
    const ledgerKey = `${actorId}:${requestId}`;
    const existing = ledger.get(ledgerKey);
    if (existing) {
      if (existing.operation === "open_shift" && existing.canonical === "{}") {
        return { ok: true, data: existing.response };
      }
      return { ok: false, code: "IDEMPOTENCY_CONFLICT" };
    }
    if (shifts.some((s) => s.status !== "APPROVED")) {
      return { ok: false, code: "SHIFT_EXISTS" };
    }
    const active = nozzles.filter((n) => n.isActive);
    if (active.length === 0) return { ok: false, code: "NO_ACTIVE_NOZZLES" };
    if (active.length > 100) return { ok: false, code: "INTEGRITY_ERROR" };

    // Transactional rollback simulation
    const snapshotShiftCount = shifts.length;
    const snapshotAuditCount = auditLogs.length;
    try {
      const shiftId = `00000000-0000-4000-8000-${String(nextShiftNum).padStart(12, "0")}`;
      const readings = [...active]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((n) => ({
          nozzleId: n.id,
          code: n.code,
          product: n.product,
          opening: resolveOpening(n.id),
          closing: null,
          price: n.price,
        }));
      const newShift: SimShift = {
        id: shiftId,
        shiftNumber: nextShiftNum++,
        attendantId: actorId,
        status: "OPEN",
        threshold,
        readings,
      };
      shifts.push(newShift);
      if (injectFaultOnAudit) throw new Error("INTERNAL_SIMULATED_FAULT");
      auditLogs.push({ action: "SHIFT_OPENED", requestId, actorId, shiftId });
      const dto = { shift: newShift, readings, collections: null };
      ledger.set(ledgerKey, { operation: "open_shift", canonical: "{}", response: dto });
      return { ok: true, data: dto };
    } catch (err) {
      shifts.length = snapshotShiftCount;
      auditLogs.length = snapshotAuditCount;
      const msg = err instanceof Error ? err.message : "INTERNAL";
      return { ok: false, code: msg === "INTEGRITY_ERROR" ? "INTEGRITY_ERROR" : "INTERNAL" };
    }
  };

  const getAvailability = (actorId: string | null) => {
    if (!actorId) return { ok: false, code: "UNAUTHENTICATED" };
    const profile = profiles.get(actorId);
    if (!profile || !profile.isActive) return { ok: false, code: "FORBIDDEN" };
    if (!settingsPresent) return { ok: false, code: "CONFIG_MISSING" };
    const unresolved = shifts.some((s) => s.status !== "APPROVED");
    const activeCount = nozzles.filter((n) => n.isActive).length;
    return { ok: true, data: { available: !unresolved && activeCount >= 1 && activeCount <= 100 } };
  };

  const getCurrentShift = (actorId: string | null) => {
    if (!actorId) return { ok: false, code: "UNAUTHENTICATED" };
    const profile = profiles.get(actorId);
    if (!profile || !profile.isActive) return { ok: false, code: "FORBIDDEN" };
    const unresolved = shifts.find((s) => s.status !== "APPROVED") ?? null;
    if (!unresolved) return { ok: true, data: { shift: null } };
    if (profile.role === "MANAGER" || unresolved.attendantId === actorId) {
      return { ok: true, data: { shift: unresolved } };
    }
    return { ok: true, data: { shift: null } };
  };

  return {
    nozzles,
    shifts,
    auditLogs,
    ledger,
    setSettingsPresent: (v: boolean) => {
      settingsPresent = v;
    },
    setThreshold: (v: string) => {
      threshold = v;
    },
    setInjectFaultOnAudit: (v: boolean) => {
      injectFaultOnAudit = v;
    },
    openShift,
    getAvailability,
    getCurrentShift,
  };
}

test("baseline continuity, inactive exclusion, snapshot immutability, and error cases", async () => {
  const sim = createSimStation();

  // No active nozzles
  assert.equal(sim.openShift("att-1", "10000000-0000-4000-8000-000000000001").code, "NO_ACTIVE_NOZZLES");
  assert.deepEqual(sim.getAvailability("att-1"), { ok: true, data: { available: false } });

  // Add active + inactive nozzles
  sim.nozzles.push(
    { id: "n1", code: "P01", product: "PETROL", price: "102.50", initial: "12500.000", isActive: true },
    { id: "n2", code: "D01", product: "DIESEL", price: "94.00", initial: "8200.000", isActive: true },
    { id: "n3", code: "P02", product: "PETROL", price: "102.50", initial: "500.000", isActive: false },
  );

  // Unauthorized role & inactive profile
  assert.equal(sim.openShift(null, "10000000-0000-4000-8000-000000000001").code, "UNAUTHENTICATED");
  assert.equal(sim.openShift("mgr-1", "10000000-0000-4000-8000-000000000001").code, "FORBIDDEN");
  assert.equal(sim.openShift("att-inactive", "10000000-0000-4000-8000-000000000001").code, "FORBIDDEN");
  assert.equal(sim.getAvailability("att-inactive").code, "FORBIDDEN");
  assert.equal(sim.getCurrentShift("att-inactive").code, "FORBIDDEN");

  // Failure rollback leaves zero shift/audit/ledger records
  sim.setInjectFaultOnAudit(true);
  assert.equal(sim.openShift("att-1", "10000000-0000-4000-8000-000000000002").code, "INTERNAL");
  assert.equal(sim.shifts.length, 0);
  assert.equal(sim.auditLogs.length, 0);
  assert.equal(sim.ledger.size, 0);
  sim.setInjectFaultOnAudit(false);

  // First shift uses initial_reading and excludes inactive nozzle
  const req1 = "10000000-0000-4000-8000-000000000003";
  const s1 = sim.openShift("att-1", req1);
  assert.equal(s1.ok, true);
  assert.equal(sim.shifts[0]?.readings.length, 2);
  assert.equal(sim.shifts[0]?.readings[0]?.opening, "12500.000");
  assert.equal(sim.shifts[0]?.readings[1]?.opening, "8200.000");

  // Duplicate request replay returns identical response without duplicate shift/audit
  const replay = sim.openShift("att-1", req1);
  assert.deepEqual(replay, s1);
  assert.equal(sim.shifts.length, 1);
  assert.equal(sim.auditLogs.length, 1);

  // Cross-attendant current-shift isolation & availability
  assert.deepEqual(sim.getAvailability("att-2"), { ok: true, data: { available: false } });
  assert.deepEqual(sim.getCurrentShift("att-2"), { ok: true, data: { shift: null } });
  assert.equal(sim.getCurrentShift("att-1").data?.shift?.id, sim.shifts[0]?.id);
  assert.equal(sim.getCurrentShift("mgr-1").data?.shift?.id, sim.shifts[0]?.id);

  // Idempotency conflict when same key reused on different operation
  sim.ledger.set("att-1:10000000-0000-4000-8000-000000000099", {
    operation: "save_shift_draft",
    canonical: "{}",
    response: {},
  });
  assert.equal(sim.openShift("att-1", "10000000-0000-4000-8000-000000000099").code, "IDEMPOTENCY_CONFLICT");

  // Concurrent / overlapping opening attempt rejected while OPEN, SUBMITTED, or RETURNED
  const [raceA, raceB] = await Promise.all([
    Promise.resolve(sim.openShift("att-2", "10000000-0000-4000-8000-000000000004")),
    Promise.resolve(sim.openShift("att-1", "10000000-0000-4000-8000-000000000005")),
  ]);
  assert.equal(raceA.code, "SHIFT_EXISTS");
  assert.equal(raceB.code, "SHIFT_EXISTS");

  // Master price change does NOT mutate unresolved shift snapshot
  sim.nozzles[0]!.price = "105.00";
  assert.equal(sim.shifts[0]?.readings[0]?.price, "102.50");

  // SUBMITTED and RETURNED do not allow new opening and do not advance baseline
  sim.shifts[0]!.readings[0]!.closing = "12650.000";
  sim.shifts[0]!.readings[1]!.closing = "8320.000";
  sim.shifts[0]!.status = "SUBMITTED";
  assert.equal(sim.openShift("att-1", "10000000-0000-4000-8000-000000000006").code, "SHIFT_EXISTS");
  sim.shifts[0]!.status = "RETURNED";
  assert.equal(sim.openShift("att-1", "10000000-0000-4000-8000-000000000007").code, "SHIFT_EXISTS");

  // APPROVED advances baseline and picks up new master price
  sim.shifts[0]!.status = "APPROVED";
  const s2 = sim.openShift("att-2", "10000000-0000-4000-8000-000000000008");
  assert.equal(s2.ok, true);
  assert.equal(sim.shifts[1]?.readings[0]?.opening, "12650.000");
  assert.equal(sim.shifts[1]?.readings[0]?.price, "105.00");
  assert.equal(sim.shifts[1]?.readings[1]?.opening, "8320.000");
});

test("TypeScript RPC wrappers validate non-nil UUIDs and strict decimal string DTOs", async () => {
  const validShiftDetail = {
    shift: {
      id: "10000000-0000-4000-8000-000000000010",
      shift_number: "1",
      attendant_id: "10000000-0000-4000-8000-000000000001",
      status: "OPEN",
      version: 1,
      opened_at: "2026-12-01T23:00:00.000000Z",
      submitted_at: null,
      reviewed_at: null,
      reviewed_by: null,
      review_remark: null,
      threshold: "100.00",
      total_sales: null,
      total_collections: null,
      discrepancy: null,
      flagged: null,
      updated_at: "2026-12-01T23:00:00.000000Z",
    },
    readings: [
      {
        nozzle_id: "10000000-0000-4000-8000-000000000021",
        code: "P01",
        product: "PETROL",
        opening: "12500.000",
        closing: null,
        price: "102.50",
        litres: null,
        sales: null,
      },
    ],
    collections: null,
  };

  assert.ok(shiftDetailSchema.safeParse(validShiftDetail).success);
  assert.ok(availabilitySchema.safeParse({ available: true }).success);
  assert.ok(currentShiftSchema.safeParse({ shift: validShiftDetail }).success);
  assert.ok(currentShiftSchema.safeParse({ shift: null }).success);

  // Reject JSON number instead of decimal string
  const badNumberDetail = structuredClone(validShiftDetail);
  (badNumberDetail.readings[0] as unknown as { opening: number }).opening = 12500;
  assert.equal(shiftDetailSchema.safeParse(badNumberDetail).success, false);

  const nilRes = await callOpenShift(
    { rpc: async () => ({ data: null, error: null }) },
    "00000000-0000-0000-0000-000000000000",
  );
  assert.deepEqual(nilRes, { ok: false, code: "INVALID_INPUT", message: "Valid request ID is required." });

  const okOpen = await callOpenShift(
    { rpc: async () => ({ data: { ok: true, data: validShiftDetail }, error: null }) },
    "10000000-0000-4000-8000-000000000099",
  );
  assert.equal(okOpen.ok, true);

  const okAvail = await callGetStationAvailability({
    rpc: async () => ({ data: { ok: true, data: { available: true } }, error: null }),
  });
  assert.deepEqual(okAvail, { ok: true, data: { available: true } });

  const failLeak = await callGetCurrentShift({
    rpc: async () => ({ data: null, error: { message: "raw postgres error detail" } }),
  });
  assert.deepEqual(failLeak, {
    ok: false,
    code: "INTERNAL",
    message: "Operation could not be completed. Please try again.",
  });
});
