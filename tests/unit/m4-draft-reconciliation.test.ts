import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import {
  callPreviewMeterSales,
  callPreviewReconciliation,
  callSaveShiftDraft,
  callSubmitShift,
} from "../../src/lib/rpc/shift-draft";
import {
  collectionsInputSchema,
  draftReadingsArraySchema,
  meterPreviewSchema,
  reconciliationPreviewSchema,
  type RpcResult,
} from "../../src/types/contracts";

const m001 = fs.readFileSync("supabase/migrations/20261201000100_m001_foundation.sql", "utf8");
const m002 = fs.readFileSync("supabase/migrations/20261201000200_m002_config_and_audit.sql", "utf8");
const m003 = fs.readFileSync("supabase/migrations/20261201000300_m003_shift_domain.sql", "utf8");
const m004 = fs.readFileSync("supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql", "utf8");
const m005 = fs.readFileSync("supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql", "utf8");

const sha256 = (text: string) =>
  crypto.createHash("sha256").update(text).digest("hex").toUpperCase();

// Exact BigInt fixed-point decimal helpers (never JS Number for financial math; BigInt() compatible with ES2017 target).
function parseScaledBigInt(raw: string, scale: number): bigint {
  const [intPart, fracPart = ""] = raw.split(".");
  return BigInt(intPart + fracPart.padEnd(scale, "0"));
}

function formatScaledBigInt(value: bigint, scale: number): string {
  const zero = BigInt(0);
  const neg = value < zero;
  const abs = neg ? -value : value;
  const str = abs.toString().padStart(scale + 1, "0");
  const splitIdx = str.length - scale;
  return `${neg ? "-" : ""}${str.slice(0, splitIdx)}.${str.slice(splitIdx)}`;
}

// Round (litres_scaled_1000 * price_scaled_100) from scale 5 to scale 2, half away from zero (PG numeric).
function roundNozzleSalesPaise(litresMilli: bigint, pricePaise: bigint): bigint {
  const product1e5 = litresMilli * pricePaise;
  const divisor = BigInt(1000);
  const half = BigInt(500);
  const one = BigInt(1);
  const quotient = product1e5 / divisor;
  const remainder = product1e5 % divisor;
  return remainder >= half ? quotient + one : quotient;
}

function assertFailCode(res: { ok: boolean; code?: string }, expectedCode: string): void {
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, expectedCode);
  }
}

function assertRpcFailCode<T>(res: RpcResult<T>, expectedCode: string): void {
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, expectedCode);
  }
}

test("M001-M004 migrations match verified baselines and M005 preserves security invariants", () => {
  assert.equal(sha256(m001), "665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629");
  assert.equal(sha256(m002), "72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610");
  assert.equal(sha256(m003), "845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52");
  assert.equal(sha256(m004), "8D009F460ADF6477B3F35C0093978A4C52D3E3A64270D34931EB47C2CE3803F9");
  assert.ok(m005.includes("pg_catalog.abs(v_discrepancy) > v_threshold"));
  assert.ok(!m005.includes("auth.uid"));
  assert.ok(!/GRANT\s+EXECUTE\s+ON\s+FUNCTION/i.test(m005));
  assert.equal((m005.match(/SECURITY DEFINER SET search_path = ''/g) ?? []).length, 7);
});

type SimReconcileResult =
  | { ok: false; code: string }
  | {
      ok: true;
      readings: Array<{
        nozzle_id: string;
        opening: string;
        closing: string;
        price: string;
        litres: string;
        sales: string;
      }>;
      total_litres: string;
      total_sales: string;
      collections?: { cash: string; upi: string; card: string; total: string };
      total_collections?: string;
      discrepancy?: string;
      shortage?: string;
      excess?: string;
      threshold?: string;
      flagged?: boolean;
    };

// Pure state-machine & BigInt exact-decimal simulation of M005 draft, preview, and submit rules.
// NOTE: Validates contracts and calculation rules locally; NOT live PostgreSQL execution.
function createSimDraftEngine() {
  const nozzlesMaster = new Map<string, { code: string; product: "PETROL" | "DIESEL"; price: string }>([
    ["10000000-0000-4000-8000-000000000001", { code: "P01", product: "PETROL", price: "102.50" }],
    ["10000000-0000-4000-8000-000000000002", { code: "D01", product: "DIESEL", price: "94.00" }],
  ]);

  const shift = {
    id: "20000000-0000-4000-8000-000000000001",
    attendantId: "att-1",
    status: "OPEN" as "OPEN" | "SUBMITTED" | "RETURNED" | "APPROVED",
    version: 1,
    threshold: "100.00",
    submittedAt: null as string | null,
    totalSales: null as string | null,
    totalCollections: null as string | null,
    discrepancy: null as string | null,
    flagged: null as boolean | null,
  };

  const readings = new Map<
    string,
    { nozzleId: string; code: string; product: "PETROL" | "DIESEL"; opening: string; closing: string | null; price: string }
  >([
    [
      "10000000-0000-4000-8000-000000000001",
      {
        nozzleId: "10000000-0000-4000-8000-000000000001",
        code: "P01",
        product: "PETROL",
        opening: "12500.000",
        closing: null,
        price: "102.50",
      },
    ],
    [
      "10000000-0000-4000-8000-000000000002",
      {
        nozzleId: "10000000-0000-4000-8000-000000000002",
        code: "D01",
        product: "DIESEL",
        opening: "8200.000",
        closing: null,
        price: "94.00",
      },
    ],
  ]);

  let collections: { cash: string; upi: string; card: string; total: string } | null = null;
  const auditLogs: Array<{ action: string; requestId: string }> = [];
  const ledger = new Map<string, { op: string; canonical: string; response: unknown }>();
  let injectSubmitFault = false;

  const evaluateBundle = (
    inReadings: Array<{ nozzle_id: string; closing: string }>,
    inCollections: { cash: string; upi: string; card: string } | null,
  ): SimReconcileResult => {
    const parsedReadings = draftReadingsArraySchema.safeParse(inReadings);
    if (!parsedReadings.success) return { ok: false, code: "INVALID_INPUT" };
    if (parsedReadings.data.length !== readings.size) return { ok: false, code: "INVALID_INPUT" };

    const zero = BigInt(0);
    let totalLitresMilli = zero;
    let totalSalesPaise = zero;
    const computedReadings: Array<{
      nozzle_id: string;
      opening: string;
      closing: string;
      price: string;
      litres: string;
      sales: string;
    }> = [];

    for (const item of parsedReadings.data) {
      const snap = readings.get(item.nozzle_id);
      if (!snap) return { ok: false, code: "INVALID_INPUT" };
      const openMilli = parseScaledBigInt(snap.opening, 3);
      const closeMilli = parseScaledBigInt(item.closing, 3);
      if (closeMilli < openMilli) return { ok: false, code: "INVALID_INPUT" };
      const litresMilli = closeMilli - openMilli;
      const pricePaise = parseScaledBigInt(snap.price, 2);
      const salesPaise = roundNozzleSalesPaise(litresMilli, pricePaise);
      totalLitresMilli += litresMilli;
      totalSalesPaise += salesPaise;
      computedReadings.push({
        nozzle_id: item.nozzle_id,
        opening: snap.opening,
        closing: formatScaledBigInt(closeMilli, 3),
        price: snap.price,
        litres: formatScaledBigInt(litresMilli, 3),
        sales: formatScaledBigInt(salesPaise, 2),
      });
    }

    if (!inCollections) {
      return {
        ok: true,
        readings: computedReadings,
        total_litres: formatScaledBigInt(totalLitresMilli, 3),
        total_sales: formatScaledBigInt(totalSalesPaise, 2),
      };
    }

    const parsedCols = collectionsInputSchema.safeParse(inCollections);
    if (!parsedCols.success) return { ok: false, code: "INVALID_INPUT" };
    const cash = parseScaledBigInt(parsedCols.data.cash, 2);
    const upi = parseScaledBigInt(parsedCols.data.upi, 2);
    const card = parseScaledBigInt(parsedCols.data.card, 2);
    const totalColPaise = cash + upi + card;
    const thresholdPaise = parseScaledBigInt(shift.threshold, 2);
    const discrepancyPaise = totalColPaise - totalSalesPaise;
    const absDisc = discrepancyPaise < zero ? -discrepancyPaise : discrepancyPaise;
    const flagged = absDisc > thresholdPaise;

    return {
      ok: true,
      readings: computedReadings,
      total_litres: formatScaledBigInt(totalLitresMilli, 3),
      total_sales: formatScaledBigInt(totalSalesPaise, 2),
      collections: {
        cash: formatScaledBigInt(cash, 2),
        upi: formatScaledBigInt(upi, 2),
        card: formatScaledBigInt(card, 2),
        total: formatScaledBigInt(totalColPaise, 2),
      },
      total_collections: formatScaledBigInt(totalColPaise, 2),
      discrepancy: formatScaledBigInt(discrepancyPaise, 2),
      shortage: formatScaledBigInt(discrepancyPaise < zero ? -discrepancyPaise : zero, 2),
      excess: formatScaledBigInt(discrepancyPaise > zero ? discrepancyPaise : zero, 2),
      threshold: shift.threshold,
      flagged,
    };
  };

  const previewReconciliation = (
    actorId: string | null,
    role: "ATTENDANT" | "MANAGER",
    id: string,
    version: number,
    inReadings: Array<{ nozzle_id: string; closing: string }>,
    inCollections: { cash: string; upi: string; card: string },
  ): SimReconcileResult => {
    if (!actorId) return { ok: false, code: "UNAUTHENTICATED" };
    if (role !== "ATTENDANT") return { ok: false, code: "FORBIDDEN" };
    if (id !== shift.id || actorId !== shift.attendantId) return { ok: false, code: "NOT_FOUND" };
    if (shift.status !== "OPEN" && shift.status !== "RETURNED") return { ok: false, code: "INVALID_STATE" };
    if (shift.version !== version) return { ok: false, code: "STALE_VERSION" };
    return evaluateBundle(inReadings, inCollections);
  };

  const saveDraft = (
    actorId: string | null,
    role: "ATTENDANT" | "MANAGER",
    requestId: string,
    id: string,
    version: number,
    inReadings: Array<{ nozzle_id: string; closing: string }>,
    inCollections: { cash: string; upi: string; card: string },
  ): { ok: true; data: unknown } | { ok: false; code: string } => {
    if (!actorId) return { ok: false, code: "UNAUTHENTICATED" };
    if (role !== "ATTENDANT") return { ok: false, code: "FORBIDDEN" };
    const canonical = JSON.stringify({ id, version, inReadings, inCollections });
    const key = `${actorId}:${requestId}`;
    const prev = ledger.get(key);
    if (prev) {
      if (prev.op === "save_shift_draft" && prev.canonical === canonical) {
        return { ok: true, data: prev.response };
      }
      return { ok: false, code: "IDEMPOTENCY_CONFLICT" };
    }
    if (id !== shift.id || actorId !== shift.attendantId) return { ok: false, code: "NOT_FOUND" };
    if (shift.status !== "OPEN" && shift.status !== "RETURNED") return { ok: false, code: "INVALID_STATE" };
    if (shift.version !== version) return { ok: false, code: "STALE_VERSION" };

    const res = evaluateBundle(inReadings, inCollections);
    if (!res.ok) return res;
    for (const r of res.readings) {
      readings.get(r.nozzle_id)!.closing = r.closing;
    }
    collections = res.collections!;
    shift.totalSales = res.total_sales;
    shift.totalCollections = res.total_collections!;
    shift.discrepancy = res.discrepancy!;
    shift.flagged = res.flagged!;
    shift.version += 1;
    auditLogs.push({ action: "READINGS_UPDATED", requestId }, { action: "COLLECTIONS_UPDATED", requestId });
    const dto = { shift: { ...shift }, readings: res.readings, collections };
    ledger.set(key, { op: "save_shift_draft", canonical, response: dto });
    return { ok: true, data: dto };
  };

  const submitShift = (
    actorId: string | null,
    role: "ATTENDANT" | "MANAGER",
    requestId: string,
    id: string,
    version: number,
  ): { ok: true; data: unknown } | { ok: false; code: string } => {
    if (!actorId) return { ok: false, code: "UNAUTHENTICATED" };
    if (role !== "ATTENDANT") return { ok: false, code: "FORBIDDEN" };
    const canonical = JSON.stringify({ id, version });
    const key = `${actorId}:${requestId}`;
    const prev = ledger.get(key);
    if (prev) {
      if (prev.op === "submit_shift" && prev.canonical === canonical) {
        return { ok: true, data: prev.response };
      }
      return { ok: false, code: "IDEMPOTENCY_CONFLICT" };
    }
    if (id !== shift.id || actorId !== shift.attendantId) return { ok: false, code: "NOT_FOUND" };
    if (shift.status !== "OPEN" && shift.status !== "RETURNED") return { ok: false, code: "INVALID_STATE" };
    if (shift.version !== version) return { ok: false, code: "STALE_VERSION" };

    const allReadings = [...readings.values()];
    if (allReadings.some((r) => r.closing === null) || !collections) {
      return { ok: false, code: "INCOMPLETE_SHIFT" };
    }

    const recomputed = evaluateBundle(
      allReadings.map((r) => ({ nozzle_id: r.nozzleId, closing: r.closing! })),
      { cash: collections.cash, upi: collections.upi, card: collections.card },
    );
    if (!recomputed.ok) return recomputed;

    const prevState = { ...shift };
    const prevAuditLen = auditLogs.length;
    try {
      shift.status = "SUBMITTED";
      shift.submittedAt = "2026-12-01T23:15:00.000000Z";
      shift.totalSales = recomputed.total_sales;
      shift.totalCollections = recomputed.total_collections!;
      shift.discrepancy = recomputed.discrepancy!;
      shift.flagged = recomputed.flagged!;
      shift.version += 1;
      if (injectSubmitFault) throw new Error("INTERNAL");
      auditLogs.push({ action: "SHIFT_SUBMITTED", requestId });
      const dto = { shift: { ...shift }, readings: recomputed.readings, collections };
      ledger.set(key, { op: "submit_shift", canonical, response: dto });
      return { ok: true, data: dto };
    } catch {
      Object.assign(shift, prevState);
      auditLogs.length = prevAuditLen;
      return { ok: false, code: "INTERNAL" };
    }
  };

  return {
    nozzlesMaster,
    shift,
    readings,
    auditLogs,
    ledger,
    setInjectSubmitFault: (v: boolean) => {
      injectSubmitFault = v;
    },
    evaluateBundle,
    previewReconciliation,
    saveDraft,
    submitShift,
  };
}

test("per-nozzle rounding ties away from zero and threshold equality/strictness", () => {
  // 0.005 * 101.00 = 0.505 -> 0.51; two nozzles = 1.02 (not 1.01)
  const one = roundNozzleSalesPaise(BigInt(5), BigInt(10100));
  assert.equal(formatScaledBigInt(one, 2), "0.51");
  assert.equal(formatScaledBigInt(one + one, 2), "1.02");

  const sim = createSimDraftEngine();
  const baseReadings = [
    { nozzle_id: "10000000-0000-4000-8000-000000000001", closing: "12650.000" },
    { nozzle_id: "10000000-0000-4000-8000-000000000002", closing: "8320.000" },
  ];

  // Fixture: sales = 26655.00, threshold = 100.00
  const eqShort = sim.previewReconciliation("att-1", "ATTENDANT", sim.shift.id, 1, baseReadings, {
    cash: "26555.00",
    upi: "0.00",
    card: "0.00",
  });
  assert.equal(eqShort.ok, true);
  if (eqShort.ok) {
    assert.equal(eqShort.flagged, false);
    assert.equal(eqShort.discrepancy, "-100.00");
  }

  const eqExcess = sim.previewReconciliation("att-1", "ATTENDANT", sim.shift.id, 1, baseReadings, {
    cash: "26755.00",
    upi: "0.00",
    card: "0.00",
  });
  assert.equal(eqExcess.ok, true);
  if (eqExcess.ok) {
    assert.equal(eqExcess.flagged, false);
    assert.equal(eqExcess.discrepancy, "100.00");
  }

  const overShort = sim.previewReconciliation("att-1", "ATTENDANT", sim.shift.id, 1, baseReadings, {
    cash: "26554.99",
    upi: "0.00",
    card: "0.00",
  });
  assert.equal(overShort.ok, true);
  if (overShort.ok) {
    assert.equal(overShort.flagged, true);
    assert.equal(overShort.discrepancy, "-100.01");
  }

  const overExcess = sim.previewReconciliation("att-1", "ATTENDANT", sim.shift.id, 1, baseReadings, {
    cash: "26755.01",
    upi: "0.00",
    card: "0.00",
  });
  assert.equal(overExcess.ok, true);
  if (overExcess.ok) {
    assert.equal(overExcess.flagged, true);
    assert.equal(overExcess.discrepancy, "100.01");
  }

  const zeroDisc = sim.previewReconciliation("att-1", "ATTENDANT", sim.shift.id, 1, baseReadings, {
    cash: "26655.00",
    upi: "0.00",
    card: "0.00",
  });
  assert.equal(zeroDisc.ok, true);
  if (zeroDisc.ok) {
    assert.equal(zeroDisc.flagged, false);
    assert.equal(zeroDisc.discrepancy, "0.00");
  }
});

test("draft validation, snapshots, preview isolation, and submission lifecycle", () => {
  const sim = createSimDraftEngine();
  const n1 = "10000000-0000-4000-8000-000000000001";
  const n2 = "10000000-0000-4000-8000-000000000002";

  // Incomplete submission rejected before draft saved
  assertFailCode(
    sim.submitShift("att-1", "ATTENDANT", "30000000-0000-4000-8000-000000000001", sim.shift.id, 1),
    "INCOMPLETE_SHIFT",
  );

  // Validation failures on draft save
  assertFailCode(
    sim.saveDraft("att-1", "ATTENDANT", "r1", sim.shift.id, 1, [{ nozzle_id: n1, closing: "12650.000" }], {
      cash: "0.00",
      upi: "0.00",
      card: "0.00",
    }),
    "INVALID_INPUT",
  ); // missing nozzle
  assertFailCode(
    sim.saveDraft(
      "att-1",
      "ATTENDANT",
      "r2",
      sim.shift.id,
      1,
      [
        { nozzle_id: n1, closing: "12650.000" },
        { nozzle_id: n1, closing: "12650.000" },
      ],
      { cash: "0.00", upi: "0.00", card: "0.00" },
    ),
    "INVALID_INPUT",
  ); // duplicate nozzle
  assertFailCode(
    sim.saveDraft(
      "att-1",
      "ATTENDANT",
      "r3",
      sim.shift.id,
      1,
      [
        { nozzle_id: n1, closing: "12650.000" },
        { nozzle_id: "99999999-0000-4000-8000-000000000099", closing: "8320.000" },
      ],
      { cash: "0.00", upi: "0.00", card: "0.00" },
    ),
    "INVALID_INPUT",
  ); // foreign nozzle
  assertFailCode(
    sim.saveDraft(
      "att-1",
      "ATTENDANT",
      "r4",
      sim.shift.id,
      1,
      [
        { nozzle_id: n1, closing: "12499.999" },
        { nozzle_id: n2, closing: "8320.000" },
      ],
      { cash: "0.00", upi: "0.00", card: "0.00" },
    ),
    "INVALID_INPUT",
  ); // closing below opening
  assertFailCode(
    sim.saveDraft(
      "att-1",
      "ATTENDANT",
      "r5",
      sim.shift.id,
      1,
      [
        { nozzle_id: n1, closing: "12650.000" },
        { nozzle_id: n2, closing: "8320.000" },
      ],
      { cash: "-1.00", upi: "0.00", card: "0.00" },
    ),
    "INVALID_INPUT",
  ); // negative collection
  assertFailCode(
    sim.saveDraft(
      "att-1",
      "ATTENDANT",
      "r6",
      sim.shift.id,
      1,
      [
        { nozzle_id: n1, closing: "12650.0001" },
        { nozzle_id: n2, closing: "8320.000" },
      ],
      { cash: "0.00", upi: "0.00", card: "0.00" },
    ),
    "INVALID_INPUT",
  ); // invalid decimal precision

  // Equal closing = zero sales accepted
  const zeroDraft = sim.saveDraft(
    "att-1",
    "ATTENDANT",
    "r-zero",
    sim.shift.id,
    1,
    [
      { nozzle_id: n1, closing: "12500.000" },
      { nozzle_id: n2, closing: "8200.000" },
    ],
    { cash: "0.00", upi: "0.00", card: "0.00" },
  );
  assert.equal(zeroDraft.ok, true);
  assert.equal(sim.shift.version, 2);
  assert.equal(sim.shift.totalSales, "0.00");

  // Master price change does NOT alter existing shift snapshots
  sim.nozzlesMaster.get(n1)!.price = "105.00";
  const fixtureReadings = [
    { nozzle_id: n1, closing: "12650.000" },
    { nozzle_id: n2, closing: "8320.000" },
  ];
  const fixtureCols = { cash: "10000.00", upi: "12000.00", card: "4500.00" };

  // Preview does NOT mutate version, audit, or ledger
  const preview = sim.previewReconciliation("att-1", "ATTENDANT", sim.shift.id, 2, fixtureReadings, fixtureCols);
  assert.equal(preview.ok, true);
  if (preview.ok) {
    assert.equal(preview.total_sales, "26655.00");
    assert.equal(preview.total_collections, "26500.00");
    assert.equal(preview.discrepancy, "-155.00");
    assert.equal(preview.flagged, true);
  }
  assert.equal(sim.shift.version, 2);
  assert.equal(sim.auditLogs.length, 2);
  assert.equal(sim.ledger.size, 1);

  // Wrong attendant / manager rejected
  assertFailCode(sim.saveDraft("att-2", "ATTENDANT", "r7", sim.shift.id, 2, fixtureReadings, fixtureCols), "NOT_FOUND");
  assertFailCode(sim.saveDraft("mgr-1", "MANAGER", "r8", sim.shift.id, 2, fixtureReadings, fixtureCols), "FORBIDDEN");

  // Save fixture draft (version 2 -> 3)
  const saved = sim.saveDraft("att-1", "ATTENDANT", "r-fix", sim.shift.id, 2, fixtureReadings, fixtureCols);
  assert.equal(saved.ok, true);
  assert.equal(sim.shift.version, 3);
  assert.equal(sim.readings.get(n1)?.opening, "12500.000");
  assert.equal(sim.readings.get(n1)?.price, "102.50");

  // Failed submission leaves shift unchanged in OPEN state
  sim.setInjectSubmitFault(true);
  assertFailCode(sim.submitShift("att-1", "ATTENDANT", "sub-fault", sim.shift.id, 3), "INTERNAL");
  assert.equal(sim.shift.status, "OPEN");
  assert.equal(sim.shift.version, 3);
  sim.setInjectSubmitFault(false);

  // Wrong attendant / manager submit rejected
  assertFailCode(sim.submitShift("att-2", "ATTENDANT", "sub-wrong", sim.shift.id, 3), "NOT_FOUND");
  assertFailCode(sim.submitShift("mgr-1", "MANAGER", "sub-mgr", sim.shift.id, 3), "FORBIDDEN");

  // Valid submission (version 3 -> 4) matches preview calculation
  const subKey = "sub-ok";
  const sub = sim.submitShift("att-1", "ATTENDANT", subKey, sim.shift.id, 3);
  assert.equal(sub.ok, true);
  assert.equal(sim.shift.status, "SUBMITTED");
  assert.equal(sim.shift.version, 4);
  if (preview.ok) {
    assert.equal(sim.shift.totalSales, preview.total_sales);
    assert.equal(sim.shift.totalCollections, preview.total_collections);
    assert.equal(sim.shift.discrepancy, preview.discrepancy);
    assert.equal(sim.shift.flagged, preview.flagged);
  }

  // Duplicate submission retry is idempotent; different payload with same key conflicts
  assert.deepEqual(sim.submitShift("att-1", "ATTENDANT", subKey, sim.shift.id, 3), sub);
  assertFailCode(sim.submitShift("att-1", "ATTENDANT", subKey, sim.shift.id, 4), "IDEMPOTENCY_CONFLICT");

  // Submitted and Approved shifts reject attendant draft edits
  assertFailCode(sim.saveDraft("att-1", "ATTENDANT", "r-after-sub", sim.shift.id, 4, fixtureReadings, fixtureCols), "INVALID_STATE");
  sim.shift.status = "APPROVED";
  assertFailCode(sim.saveDraft("att-1", "ATTENDANT", "r-after-app", sim.shift.id, 4, fixtureReadings, fixtureCols), "INVALID_STATE");
});

test("TypeScript draft, preview, and submit RPC wrappers enforce strict schemas and reject invalid inputs", async () => {
  const n1 = "10000000-0000-4000-8000-000000000001";
  const shiftId = "20000000-0000-4000-8000-000000000001";
  const reqId = "30000000-0000-4000-8000-000000000001";

  const badMeter = await callPreviewMeterSales(
    { rpc: async () => ({ data: null, error: null }) },
    shiftId,
    1,
    [{ nozzle_id: n1, closing: "12650.0001" }],
  );
  assertRpcFailCode(badMeter, "INVALID_INPUT");

  const badNilReq = await callSaveShiftDraft(
    { rpc: async () => ({ data: null, error: null }) },
    "00000000-0000-0000-0000-000000000000",
    shiftId,
    1,
    [{ nozzle_id: n1, closing: "12650.000" }],
    { cash: "0.00", upi: "0.00", card: "0.00" },
  );
  assertRpcFailCode(badNilReq, "INVALID_INPUT");

  // Reject meter preview DTO containing payment/discrepancy fields
  const leakedMeter = {
    id: shiftId,
    version: 1,
    readings: [],
    total_litres: "150.000",
    total_sales: "15375.00",
    discrepancy: "-100.00",
  };
  assert.equal(meterPreviewSchema.safeParse(leakedMeter).success, false);

  const validReconcil = {
    id: shiftId,
    version: 1,
    readings: [
      {
        nozzle_id: n1,
        code: "P01",
        product: "PETROL",
        opening: "12500.000",
        closing: "12650.000",
        price: "102.50",
        litres: "150.000",
        sales: "15375.00",
      },
    ],
    total_litres: "150.000",
    total_sales: "15375.00",
    collections: { cash: "10000.00", upi: "5000.00", card: "200.00", total: "15200.00" },
    total_collections: "15200.00",
    discrepancy: "-175.00",
    shortage: "175.00",
    excess: "0.00",
    threshold: "100.00",
    flagged: true,
  };
  assert.ok(reconciliationPreviewSchema.safeParse(validReconcil).success);

  const okRec = await callPreviewReconciliation(
    { rpc: async () => ({ data: { ok: true, data: validReconcil }, error: null }) },
    shiftId,
    1,
    [{ nozzle_id: n1, closing: "12650.000" }],
    { cash: "10000.00", upi: "5000.00", card: "200.00" },
  );
  assert.equal(okRec.ok, true);

  const badSub = await callSubmitShift(
    { rpc: async () => ({ data: null, error: { message: "raw postgres stack" } }) },
    reqId,
    shiftId,
    1,
  );
  assert.deepEqual(badSub, {
    ok: false,
    code: "INTERNAL",
    message: "Operation could not be completed. Please try again.",
  });
});
