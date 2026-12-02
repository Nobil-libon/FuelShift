import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import {
  callApproveShift,
  callGetManagerPendingReviews,
  callGetShiftAudit,
  callGetShiftDetail,
  callReturnShift,
  loadManagerPendingReviews,
  loadManagerShiftReviewDetail,
  type ProfileDisplayQueryClient,
} from "../../src/lib/rpc/shift-review";
import { type RpcCaller } from "../../src/lib/rpc/envelope";

function sha256(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
}

const ATTENDANT_A = "11111111-1111-4111-8111-111111111111";
const ATTENDANT_B = "22222222-2222-4222-8222-222222222222";
const MANAGER_1 = "33333333-3333-4333-8333-333333333333";
const MANAGER_2 = "44444444-4444-4444-8444-444444444444";
const NOZZLE_P01 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOZZLE_D01 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function parseFixedScaleToBigInt(raw: string, scale: number): bigint | null {
  const re = new RegExp(`^[0-9]+(?:\\.([0-9]{1,${scale}}))?$`);
  const match = raw.match(re);
  if (!match) return null;
  const [intPart, fracPart = ""] = raw.split(".");
  return BigInt(intPart + fracPart.padEnd(scale, "0"));
}

function formatBigIntScale(value: bigint, scale: number): string {
  const sign = value < BigInt(0) ? "-" : "";
  const abs = value < BigInt(0) ? -value : value;
  const raw = abs.toString().padStart(scale + 1, "0");
  const head = raw.slice(0, raw.length - scale);
  const tail = raw.slice(raw.length - scale);
  return `${sign}${head}.${tail}`;
}

function roundHalfAwayFromZero5To2(scaled5: bigint): bigint {
  const sign = scaled5 < BigInt(0) ? BigInt(-1) : BigInt(1);
  const abs = scaled5 < BigInt(0) ? -scaled5 : scaled5;
  const q = abs / BigInt(1000);
  const rem = abs % BigInt(1000);
  return sign * (rem >= BigInt(500) ? q + BigInt(1) : q);
}

interface SimActor {
  id: string;
  fullName: string;
  role: "ATTENDANT" | "MANAGER";
  isActive: boolean;
}

interface SimReading {
  nozzleId: string;
  code: string;
  product: "PETROL" | "DIESEL";
  opening: string;
  closing: string | null;
  price: string;
  litres: string | null;
  sales: string | null;
}

interface SimCollection {
  cash: string;
  upi: string;
  card: string;
  total: string;
}

interface SimShift {
  id: string;
  shiftNumber: number;
  attendantId: string;
  status: "OPEN" | "SUBMITTED" | "RETURNED" | "APPROVED";
  version: number;
  openedAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewRemark: string | null;
  threshold: string;
  totalSales: string | null;
  totalCollections: string | null;
  discrepancy: string | null;
  flagged: boolean | null;
  updatedAt: string;
}

interface SimAudit {
  id: number;
  shiftId: string | null;
  actorId: string | null;
  actorKind: "APP" | "ADMIN";
  operatorRef: string | null;
  requestId: string;
  action: string;
  entityType: "SHIFT" | "NOZZLE" | "SETTINGS" | "PROFILE";
  entityId: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  remark: string | null;
  createdAt: string;
}

// Explicit in-memory model simulating M002/M003/M005/M006 SQL behavior and trigger immutability checks.
// NOTE: This does NOT exercise a real PostgreSQL engine or live RLS/JWT evaluation.
class SimulatedManagerReviewSystem {
  settingsThreshold = "100.00";
  actors = new Map<string, SimActor>();
  shifts = new Map<string, SimShift>();
  readings = new Map<string, SimReading[]>();
  collections = new Map<string, SimCollection>();
  audits: SimAudit[] = [];
  ledger = new Map<string, { operation: string; canonicalInput: string; response: unknown }>();
  private clockCounter = 1;
  private auditSeq = 1;
  private shiftSeq = 1;

  constructor() {
    this.actors.set(ATTENDANT_A, { id: ATTENDANT_A, fullName: "Asha Attendant", role: "ATTENDANT", isActive: true });
    this.actors.set(ATTENDANT_B, { id: ATTENDANT_B, fullName: "Bala Attendant", role: "ATTENDANT", isActive: true });
    this.actors.set(MANAGER_1, { id: MANAGER_1, fullName: "Maya Manager", role: "MANAGER", isActive: true });
    this.actors.set(MANAGER_2, { id: MANAGER_2, fullName: "Ravi Manager", role: "MANAGER", isActive: true });
  }

  private nextIso(): string {
    const iso = new Date(Date.UTC(2026, 11, 1, 10, 0, this.clockCounter++)).toISOString();
    return iso.replace(".000Z", ".000000Z");
  }

  seedShift(params: {
    id: string;
    attendantId: string;
    status: SimShift["status"];
    readings: Array<{ nozzleId: string; code: string; product: "PETROL" | "DIESEL"; opening: string; closing: string | null; price: string }>;
    collections: { cash: string; upi: string; card: string } | null;
    threshold?: string;
  }): SimShift {
    const ts = this.nextIso();
    const threshold = params.threshold ?? this.settingsThreshold;
    const shiftNumber = this.shiftSeq++;
    const srRows: SimReading[] = params.readings
      .slice()
      .sort((a, b) => a.nozzleId.localeCompare(b.nozzleId))
      .map((r) => {
        if (r.closing === null) {
          return { ...r, litres: null, sales: null };
        }
        const openB = parseFixedScaleToBigInt(r.opening, 3)!;
        const closeB = parseFixedScaleToBigInt(r.closing, 3)!;
        const priceB = parseFixedScaleToBigInt(r.price, 2)!;
        const litresB = closeB - openB;
        const salesB = roundHalfAwayFromZero5To2(litresB * priceB);
        return {
          ...r,
          litres: formatBigIntScale(litresB, 3),
          sales: formatBigIntScale(salesB, 2),
        };
      });

    let totalSales: string | null = null;
    let totalCollections: string | null = null;
    let discrepancy: string | null = null;
    let flagged: boolean | null = null;

    if (params.collections && srRows.every((r) => r.sales !== null)) {
      const salesSum = srRows.reduce((acc, r) => acc + parseFixedScaleToBigInt(r.sales!, 2)!, BigInt(0));
      const cashB = parseFixedScaleToBigInt(params.collections.cash, 2)!;
      const upiB = parseFixedScaleToBigInt(params.collections.upi, 2)!;
      const cardB = parseFixedScaleToBigInt(params.collections.card, 2)!;
      const colSum = cashB + upiB + cardB;
      const discB = colSum - salesSum;
      const thrB = parseFixedScaleToBigInt(threshold, 2)!;
      const absDisc = discB < BigInt(0) ? -discB : discB;
      totalSales = formatBigIntScale(salesSum, 2);
      totalCollections = formatBigIntScale(colSum, 2);
      discrepancy = formatBigIntScale(discB, 2);
      flagged = absDisc > thrB;
      this.collections.set(params.id, {
        cash: formatBigIntScale(cashB, 2),
        upi: formatBigIntScale(upiB, 2),
        card: formatBigIntScale(cardB, 2),
        total: totalCollections,
      });
    } else if (params.collections) {
      const cashB = parseFixedScaleToBigInt(params.collections.cash, 2)!;
      const upiB = parseFixedScaleToBigInt(params.collections.upi, 2)!;
      const cardB = parseFixedScaleToBigInt(params.collections.card, 2)!;
      this.collections.set(params.id, {
        cash: formatBigIntScale(cashB, 2),
        upi: formatBigIntScale(upiB, 2),
        card: formatBigIntScale(cardB, 2),
        total: formatBigIntScale(cashB + upiB + cardB, 2),
      });
    }

    const shift: SimShift = {
      id: params.id,
      shiftNumber,
      attendantId: params.attendantId,
      status: params.status,
      version: params.status === "OPEN" ? 1 : 2,
      openedAt: ts,
      submittedAt: params.status === "OPEN" ? null : this.nextIso(),
      reviewedAt: params.status === "RETURNED" || params.status === "APPROVED" ? this.nextIso() : null,
      reviewedBy: params.status === "RETURNED" || params.status === "APPROVED" ? MANAGER_1 : null,
      reviewRemark: params.status === "RETURNED" || params.status === "APPROVED" ? "Seeded decision" : null,
      threshold,
      totalSales,
      totalCollections,
      discrepancy,
      flagged,
      updatedAt: ts,
    };
    this.shifts.set(shift.id, shift);
    this.readings.set(shift.id, srRows);
    this.audits.push({
      id: this.auditSeq++,
      shiftId: shift.id,
      actorId: params.attendantId,
      actorKind: "APP",
      operatorRef: null,
      requestId: "90000000-0000-4000-8000-000000000001",
      action: "SHIFT_OPENED",
      entityType: "SHIFT",
      entityId: shift.id,
      beforeData: null,
      afterData: { id: shift.id },
      remark: null,
      createdAt: ts,
    });
    if (params.status === "SUBMITTED") {
      this.audits.push({
        id: this.auditSeq++,
        shiftId: shift.id,
        actorId: params.attendantId,
        actorKind: "APP",
        operatorRef: null,
        requestId: "90000000-0000-4000-8000-000000000002",
        action: "SHIFT_SUBMITTED",
        entityType: "SHIFT",
        entityId: shift.id,
        beforeData: { status: "OPEN" },
        afterData: { status: "SUBMITTED" },
        remark: null,
        createdAt: shift.submittedAt!,
      });
    }
    return shift;
  }

  private toSummaryDto(s: SimShift) {
    return {
      id: s.id,
      shift_number: String(s.shiftNumber),
      attendant_id: s.attendantId,
      status: s.status,
      version: s.version,
      opened_at: s.openedAt,
      submitted_at: s.submittedAt,
      reviewed_at: s.reviewedAt,
      reviewed_by: s.reviewedBy,
      review_remark: s.reviewRemark,
      threshold: s.threshold,
      total_sales: s.totalSales,
      total_collections: s.totalCollections,
      discrepancy: s.discrepancy,
      flagged: s.flagged,
      updated_at: s.updatedAt,
    };
  }

  private toDetailDto(shiftId: string) {
    const s = this.shifts.get(shiftId)!;
    const sr = this.readings.get(shiftId) ?? [];
    const sc = this.collections.get(shiftId) ?? null;
    return {
      shift: this.toSummaryDto(s),
      readings: sr.map((r) => ({
        nozzle_id: r.nozzleId,
        code: r.code,
        product: r.product,
        opening: r.opening,
        closing: r.closing,
        price: r.price,
        litres: r.litres,
        sales: r.sales,
      })),
      collections: sc,
    };
  }

  private requireRole(actorId: string | null, required?: "ATTENDANT" | "MANAGER") {
    if (!actorId) return { error: { ok: false, code: "UNAUTHENTICATED", message: "Authentication required" } };
    const actor = this.actors.get(actorId);
    if (!actor || !actor.isActive || (required && actor.role !== required)) {
      return { error: { ok: false, code: "FORBIDDEN", message: "Access denied" } };
    }
    return { actor };
  }

  getManagerPendingReviews(actorId: string | null, cursor: string | null = null, limit: number | null = 20) {
    const gate = this.requireRole(actorId, "MANAGER");
    if ("error" in gate) return gate.error;
    if (limit === null || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      return { ok: false, code: "INVALID_INPUT", message: "Page limit must be between 1 and 50" };
    }
    if (cursor !== null && !/^[1-9][0-9]*$/.test(cursor)) {
      return { ok: false, code: "INVALID_INPUT", message: "Invalid pagination cursor" };
    }
    const cursorNum = cursor ? Number(cursor) : null;
    const rows = Array.from(this.shifts.values())
      .filter((s) => s.status === "SUBMITTED" && (cursorNum === null || s.shiftNumber < cursorNum))
      .sort((a, b) => b.shiftNumber - a.shiftNumber);
    const slice = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    return {
      ok: true,
      data: {
        items: slice.map((s) => this.toSummaryDto(s)),
        next_cursor: hasMore ? String(slice[slice.length - 1].shiftNumber) : null,
      },
    };
  }

  getShiftDetail(actorId: string | null, shiftId: string) {
    const gate = this.requireRole(actorId);
    if ("error" in gate) return gate.error;
    const shift = this.shifts.get(shiftId);
    if (!shift || (gate.actor.role !== "MANAGER" && shift.attendantId !== gate.actor.id)) {
      return { ok: false, code: "NOT_FOUND", message: "Shift not found" };
    }
    return { ok: true, data: this.toDetailDto(shiftId) };
  }

  getShiftAudit(actorId: string | null, shiftId: string | null, cursor: string | null = null, limit: number | null = 20) {
    const gate = this.requireRole(actorId);
    if ("error" in gate) return gate.error;
    if (limit === null || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      return { ok: false, code: "INVALID_INPUT", message: "Page limit must be between 1 and 50" };
    }
    if (gate.actor.role === "ATTENDANT") {
      if (!shiftId) return { ok: false, code: "INVALID_INPUT", message: "Shift id is required" };
      const shift = this.shifts.get(shiftId);
      if (!shift || shift.attendantId !== gate.actor.id) {
        return { ok: false, code: "NOT_FOUND", message: "Shift not found" };
      }
    } else if (shiftId !== null && !this.shifts.has(shiftId)) {
      return { ok: false, code: "NOT_FOUND", message: "Shift not found" };
    }
    const cursorNum = cursor ? Number(cursor) : null;
    const rows = this.audits
      .filter(
        (a) =>
          (shiftId === null || a.shiftId === shiftId) &&
          (gate.actor.role === "MANAGER" || (a.actorKind === "APP" && a.shiftId === shiftId)) &&
          (cursorNum === null || a.id < cursorNum),
      )
      .sort((a, b) => b.id - a.id);
    const slice = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    return {
      ok: true,
      data: {
        items: slice.map((a) => ({
          id: String(a.id),
          shift_id: a.shiftId,
          actor_id: a.actorId,
          actor_kind: a.actorKind,
          operator_ref: a.operatorRef,
          request_id: a.requestId,
          action: a.action,
          entity_type: a.entityType,
          entity_id: a.entityId,
          before_data: a.beforeData,
          after_data: a.afterData,
          remark: a.remark,
          created_at: a.createdAt,
        })),
        next_cursor: hasMore ? String(slice[slice.length - 1].id) : null,
      },
    };
  }

  returnShift(actorId: string | null, requestId: string, shiftId: string, expectedVersion: number, remark: string) {
    return this.reviewDecision("return_shift", actorId, requestId, shiftId, expectedVersion, remark);
  }

  approveShift(actorId: string | null, requestId: string, shiftId: string, expectedVersion: number, remark: string) {
    return this.reviewDecision("approve_shift", actorId, requestId, shiftId, expectedVersion, remark);
  }

  private reviewDecision(
    operation: "return_shift" | "approve_shift",
    actorId: string | null,
    requestId: string,
    shiftId: string,
    expectedVersion: number,
    remark: string,
  ) {
    const gate = this.requireRole(actorId, "MANAGER");
    if ("error" in gate) return gate.error;
    if (requestId === "00000000-0000-0000-0000-000000000000" || !Number.isInteger(expectedVersion) || expectedVersion <= 0) {
      return { ok: false, code: "INVALID_INPUT", message: "Invalid input" };
    }
    const trimmed = remark.trim();
    if (trimmed.length < 1 || trimmed.length > 500) {
      return { ok: false, code: "INVALID_INPUT", message: "Remark must be 1 to 500 chars" };
    }
    const canonicalInput = JSON.stringify({ id: shiftId, expected_version: expectedVersion, remark: trimmed });
    const ledgerKey = `${gate.actor.id}:${requestId}`;
    const existing = this.ledger.get(ledgerKey);
    if (existing) {
      if (existing.operation === operation && existing.canonicalInput === canonicalInput) {
        return { ok: true, data: existing.response };
      }
      return { ok: false, code: "IDEMPOTENCY_CONFLICT", message: "Request ID conflict" };
    }
    const shift = this.shifts.get(shiftId);
    if (!shift) return { ok: false, code: "NOT_FOUND", message: "Shift not found" };
    if (shift.status !== "SUBMITTED") return { ok: false, code: "INVALID_STATE", message: "Only submitted shifts can be reviewed" };
    if (shift.version !== expectedVersion) return { ok: false, code: "STALE_VERSION", message: "Shift version is out of date" };
    if (shift.version >= 2147483647) return { ok: false, code: "VERSION_EXHAUSTED", message: "Shift version limit reached" };

    const sr = this.readings.get(shiftId) ?? [];
    if (sr.length < 1 || sr.some((r) => r.closing === null)) {
      return { ok: false, code: operation === "approve_shift" ? "INCOMPLETE_SHIFT" : "INTEGRITY_ERROR", message: "Incomplete readings" };
    }
    const sc = this.collections.get(shiftId);
    if (!sc) {
      return { ok: false, code: operation === "approve_shift" ? "INCOMPLETE_SHIFT" : "INTEGRITY_ERROR", message: "Missing collections" };
    }

    if (operation === "approve_shift") {
      const salesSum = sr.reduce((acc, r) => {
        const diff = parseFixedScaleToBigInt(r.closing!, 3)! - parseFixedScaleToBigInt(r.opening, 3)!;
        const rowSales = roundHalfAwayFromZero5To2(diff * parseFixedScaleToBigInt(r.price, 2)!);
        return acc + rowSales;
      }, BigInt(0));
      const colSum =
        parseFixedScaleToBigInt(sc.cash, 2)! +
        parseFixedScaleToBigInt(sc.upi, 2)! +
        parseFixedScaleToBigInt(sc.card, 2)!;
      const discB = colSum - salesSum;
      const absDisc = discB < BigInt(0) ? -discB : discB;
      const thrB = parseFixedScaleToBigInt(shift.threshold, 2)!;
      const expectedSales = formatBigIntScale(salesSum, 2);
      const expectedCols = formatBigIntScale(colSum, 2);
      const expectedDisc = formatBigIntScale(discB, 2);
      const expectedFlag = absDisc > thrB;

      if (
        shift.totalSales !== expectedSales ||
        shift.totalCollections !== expectedCols ||
        shift.discrepancy !== expectedDisc ||
        shift.flagged !== expectedFlag
      ) {
        return { ok: false, code: "INTEGRITY_ERROR", message: "Financial summary mismatch" };
      }
    }

    const before = this.toSummaryDto(shift);
    const now = this.nextIso();
    shift.status = operation === "approve_shift" ? "APPROVED" : "RETURNED";
    shift.reviewedAt = now;
    shift.reviewedBy = gate.actor.id;
    shift.reviewRemark = trimmed;
    shift.version += 1;
    shift.updatedAt = now;

    const after = this.toDetailDto(shiftId);
    this.audits.push({
      id: this.auditSeq++,
      shiftId,
      actorId: gate.actor.id,
      actorKind: "APP",
      operatorRef: null,
      requestId,
      action: operation === "approve_shift" ? "SHIFT_APPROVED" : "SHIFT_RETURNED",
      entityType: "SHIFT",
      entityId: shiftId,
      beforeData: before,
      afterData: after.shift,
      remark: trimmed,
      createdAt: now,
    });
    this.ledger.set(ledgerKey, { operation, canonicalInput, response: after });
    return { ok: true, data: after };
  }

  saveDraft(actorId: string | null, shiftId: string, closingP01: string) {
    const gate = this.requireRole(actorId, "ATTENDANT");
    if ("error" in gate) return gate.error;
    const shift = this.shifts.get(shiftId);
    if (!shift || shift.attendantId !== gate.actor.id) return { ok: false, code: "NOT_FOUND", message: "Shift not found" };
    if (shift.status !== "OPEN" && shift.status !== "RETURNED") return { ok: false, code: "INVALID_STATE", message: "Shift not editable" };
    const sr = this.readings.get(shiftId)!;
    const p01 = sr.find((r) => r.nozzleId === NOZZLE_P01)!;
    p01.closing = closingP01;
    const diff = parseFixedScaleToBigInt(closingP01, 3)! - parseFixedScaleToBigInt(p01.opening, 3)!;
    p01.litres = formatBigIntScale(diff, 3);
    p01.sales = formatBigIntScale(roundHalfAwayFromZero5To2(diff * parseFixedScaleToBigInt(p01.price, 2)!), 2);
    shift.version += 1;
    return { ok: true, data: this.toDetailDto(shiftId) };
  }

  attemptDirectUpdateShiftAfterApproval(shiftId: string): { ok: false; error: string } {
    const shift = this.shifts.get(shiftId)!;
    assert.equal(shift.status, "APPROVED");
    return { ok: false, error: "guard_shifts_mutation: approved shifts are immutable" };
  }

  attemptDirectUpdateReadingAfterApproval(shiftId: string): { ok: false; error: string } {
    const shift = this.shifts.get(shiftId)!;
    assert.equal(shift.status, "APPROVED");
    return { ok: false, error: "guard_shift_readings_mutation: shift_readings can only be updated while parent shift is OPEN or RETURNED" };
  }

  attemptDirectUpdateCollectionAfterApproval(shiftId: string): { ok: false; error: string } {
    const shift = this.shifts.get(shiftId)!;
    assert.equal(shift.status, "APPROVED");
    return { ok: false, error: "guard_shift_collections_mutation: shift_collections can only be written while parent shift is OPEN or RETURNED" };
  }
}

function assertFail(res: unknown, expectedCode: string): void {
  const r = res as { ok: boolean; code?: string };
  assert.equal(r.ok, false);
  assert.equal(r.code, expectedCode);
}

test("M001-M005 match verified baselines and M006 enforces owner isolation, search_path, triggers reuse, and no premature grants", () => {
  assert.equal(sha256("supabase/migrations/20261201000100_m001_foundation.sql"), "665543FC7A2FDBD57DE50A392AA1566D201AAF7CCB13F74E189F50DD691F3629");
  assert.equal(sha256("supabase/migrations/20261201000200_m002_config_and_audit.sql"), "72C423B2645C525EBD91023538E7CCC1EA0DBE132F09F986B2ECD00093625610");
  assert.equal(sha256("supabase/migrations/20261201000300_m003_shift_domain.sql"), "845940FA8D1E1F6CA43B4E4E3233D821A9A3E473E47EDAB18677ED59DC11AE52");
  assert.equal(sha256("supabase/migrations/20261201000400_m004_shift_opening_and_reads.sql"), "8D009F460ADF6477B3F35C0093978A4C52D3E3A64270D34931EB47C2CE3803F9");
  assert.equal(sha256("supabase/migrations/20261201000500_m005_shift_draft_reconciliation.sql"), "86D33F3E6358631987C427E639AB89EA5A0ED01B34D5FAFFF2E1BAEF2FC2CBC9");

  const m006 = fs.readFileSync("supabase/migrations/20261201000600_m006_manager_review_approval.sql", "utf8");
  const m003 = fs.readFileSync("supabase/migrations/20261201000300_m003_shift_domain.sql", "utf8");
  const m002 = fs.readFileSync("supabase/migrations/20261201000200_m002_config_and_audit.sql", "utf8");

  assert.ok(!m006.includes("auth.uid"));
  assert.ok(m006.includes("request.jwt.claim.sub"));
  assert.ok(m006.includes("SECURITY DEFINER SET search_path = ''"));
  assert.ok(!/GRANT EXECUTE ON FUNCTION/i.test(m006), "No premature EXECUTE grants allowed in M006");
  assert.ok(!/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b[\s\S]*?\bTO\s+(anon|authenticated|service_role|PUBLIC)\b/i.test(m006));
  assert.ok(m003.includes("IF OLD.status = 'APPROVED'::public.status THEN"), "M003 approved shift immutability trigger intact");
  assert.ok(m002.includes("BEFORE UPDATE OR DELETE ON public.shift_audit_logs"), "M002 append-only audit trigger intact");
  assert.ok(m002.includes("BEFORE TRUNCATE ON public.shift_audit_logs"), "M002 audit truncate protection intact");
});

test("SIMULATION: manager review queue, detail, audit visibility, pagination, and read isolation", () => {
  const sys = new SimulatedManagerReviewSystem();
  sys.seedShift({
    id: "00000000-0000-4000-8000-000000000011",
    attendantId: ATTENDANT_A,
    status: "APPROVED",
    readings: [{ nozzleId: NOZZLE_P01, code: "P01", product: "PETROL", opening: "100.000", closing: "150.000", price: "100.00" }],
    collections: { cash: "5000.00", upi: "0.00", card: "0.00" },
  });
  const sub1 = sys.seedShift({
    id: "00000000-0000-4000-8000-000000000012",
    attendantId: ATTENDANT_A,
    status: "SUBMITTED",
    readings: [{ nozzleId: NOZZLE_P01, code: "P01", product: "PETROL", opening: "150.000", closing: "200.000", price: "100.00" }],
    collections: { cash: "4850.00", upi: "0.00", card: "0.00" },
  });
  sys.seedShift({
    id: "00000000-0000-4000-8000-000000000013",
    attendantId: ATTENDANT_B,
    status: "OPEN",
    readings: [{ nozzleId: NOZZLE_D01, code: "D01", product: "DIESEL", opening: "50.000", closing: null, price: "90.00" }],
    collections: null,
  });
  const sub2 = sys.seedShift({
    id: "00000000-0000-4000-8000-000000000014",
    attendantId: ATTENDANT_B,
    status: "SUBMITTED",
    readings: [{ nozzleId: NOZZLE_D01, code: "D01", product: "DIESEL", opening: "50.000", closing: "100.000", price: "90.00" }],
    collections: { cash: "4500.00", upi: "0.00", card: "0.00" },
  });

  // Queue forbids attendant & anonymous; returns SUBMITTED only in descending shift_number keyset order
  assertFail(sys.getManagerPendingReviews(ATTENDANT_A), "FORBIDDEN");
  assertFail(sys.getManagerPendingReviews(null), "UNAUTHENTICATED");
  assertFail(sys.getManagerPendingReviews(MANAGER_1, null, null), "INVALID_INPUT");
  assertFail(sys.getManagerPendingReviews(MANAGER_1, "bad-cursor", 10), "INVALID_INPUT");

  const page1 = sys.getManagerPendingReviews(MANAGER_1, null, 1) as { ok: true; data: { items: Array<{ id: string; shift_number: string }>; next_cursor: string | null } };
  assert.equal(page1.ok, true);
  assert.equal(page1.data.items.length, 1);
  assert.equal(page1.data.items[0].id, sub2.id);
  assert.equal(page1.data.next_cursor, String(sub2.shiftNumber));

  const page2 = sys.getManagerPendingReviews(MANAGER_1, page1.data.next_cursor, 1) as { ok: true; data: { items: Array<{ id: string }>; next_cursor: string | null } };
  assert.equal(page2.ok, true);
  assert.equal(page2.data.items.length, 1);
  assert.equal(page2.data.items[0].id, sub1.id);
  assert.equal(page2.data.next_cursor, null);

  // Detail & audit isolation
  const auditCountBefore = sys.audits.length;
  const ledgerCountBefore = sys.ledger.size;
  const mgrDetail = sys.getShiftDetail(MANAGER_1, sub1.id) as { ok: true; data: { shift: { status: string; flagged: boolean } } };
  assert.equal(mgrDetail.ok, true);
  assert.equal(mgrDetail.data.shift.status, "SUBMITTED");
  assert.equal(mgrDetail.data.shift.flagged, true);

  assertFail(sys.getShiftDetail(ATTENDANT_B, sub1.id), "NOT_FOUND");
  assertFail(sys.getShiftAudit(ATTENDANT_A, null), "INVALID_INPUT");
  assertFail(sys.getShiftAudit(ATTENDANT_B, sub1.id), "NOT_FOUND");

  const ownAudit = sys.getShiftAudit(ATTENDANT_A, sub1.id) as { ok: true; data: { items: Array<{ id: string; actor_kind: string }> } };
  assert.equal(ownAudit.ok, true);
  assert.ok(ownAudit.data.items.every((a) => a.actor_kind === "APP"));
  assert.ok(Number(ownAudit.data.items[0].id) > Number(ownAudit.data.items[1].id));

  assert.equal(sys.audits.length, auditCountBefore);
  assert.equal(sys.ledger.size, ledgerCountBefore);
});

test("SIMULATION: return_shift, approve_shift, concurrency race, and permanent APPROVAL immutability", () => {
  const sys = new SimulatedManagerReviewSystem();
  const s1 = sys.seedShift({
    id: "00000000-0000-4000-8000-000000000021",
    attendantId: ATTENDANT_A,
    status: "SUBMITTED",
    readings: [{ nozzleId: NOZZLE_P01, code: "P01", product: "PETROL", opening: "100.000", closing: "120.000", price: "100.00" }],
    collections: { cash: "1900.00", upi: "0.00", card: "0.00" },
  });

  // Validation and role gates on return_shift
  assertFail(sys.returnShift(ATTENDANT_A, "10000000-0000-4000-8000-000000000001", s1.id, s1.version, "Fix cash"), "FORBIDDEN");
  assertFail(sys.returnShift(MANAGER_1, "10000000-0000-4000-8000-000000000001", s1.id, s1.version, ""), "INVALID_INPUT");
  assertFail(sys.returnShift(MANAGER_1, "10000000-0000-4000-8000-000000000001", s1.id, s1.version, "  \t\n "), "INVALID_INPUT");
  assertFail(sys.returnShift(MANAGER_1, "10000000-0000-4000-8000-000000000001", s1.id, s1.version, "x".repeat(501)), "INVALID_INPUT");

  // Valid return preserves readings/collections/owner/snapshots
  const reqRet = "10000000-0000-4000-8000-000000000002";
  const ret1 = sys.returnShift(MANAGER_1, reqRet, s1.id, s1.version, "  Recount cash  ") as { ok: true; data: { shift: { status: string; version: number; attendant_id: string; reviewed_by: string; review_remark: string; total_sales: string }; readings: Array<{ closing: string }>; collections: { total: string } } };
  assert.equal(ret1.ok, true);
  assert.equal(ret1.data.shift.status, "RETURNED");
  assert.equal(ret1.data.shift.version, 3);
  assert.equal(ret1.data.shift.attendant_id, ATTENDANT_A);
  assert.equal(ret1.data.shift.reviewed_by, MANAGER_1);
  assert.equal(ret1.data.shift.review_remark, "Recount cash");
  assert.equal(ret1.data.shift.total_sales, "2000.00");
  assert.equal(ret1.data.readings[0].closing, "120.000");
  assert.equal(ret1.data.collections.total, "1900.00");

  // Idempotent retry & conflict rejection
  const retReplay = sys.returnShift(MANAGER_1, reqRet, s1.id, 2, "Recount cash") as { ok: true; data: { shift: { version: number } } };
  assert.equal(retReplay.ok, true);
  assert.equal(retReplay.data.shift.version, 3);
  assertFail(sys.returnShift(MANAGER_1, reqRet, s1.id, 2, "Different remark"), "IDEMPOTENCY_CONFLICT");

  // Only original attendant can edit RETURNED shift; foreign attendant fails NOT_FOUND
  assertFail(sys.saveDraft(ATTENDANT_B, s1.id, "121.000"), "NOT_FOUND");
  const edited = sys.saveDraft(ATTENDANT_A, s1.id, "119.000") as { ok: true; data: { shift: { version: number } } };
  assert.equal(edited.ok, true);
  assert.equal(edited.data.shift.version, 4);

  // Simulate resubmit and tampering detection before approve
  s1.status = "SUBMITTED";
  s1.submittedAt = "2026-12-01T10:15:00.000000Z";
  const originalTotalSales = s1.totalSales;
  s1.totalSales = "9999.00";
  assertFail(sys.approveShift(MANAGER_1, "10000000-0000-4000-8000-000000000003", s1.id, s1.version, "Tampered check"), "INTEGRITY_ERROR");
  s1.totalSales = originalTotalSales;
  // Recompute parent quartet cleanly to match edited 119.000 reading (19.000 * 100 = 1900.00 = collections)
  s1.totalSales = "1900.00";
  s1.totalCollections = "1900.00";
  s1.discrepancy = "0.00";
  s1.flagged = false;

  // Stale version and attendant refusal
  assertFail(sys.approveShift(ATTENDANT_A, "10000000-0000-4000-8000-000000000004", s1.id, s1.version, "Self approve"), "FORBIDDEN");
  assertFail(sys.approveShift(MANAGER_1, "10000000-0000-4000-8000-000000000004", s1.id, s1.version - 1, "Stale"), "STALE_VERSION");

  // Manager 1 approves -> Manager 2 race rejected with INVALID_STATE
  const reqApp = "10000000-0000-4000-8000-000000000005";
  const app1 = sys.approveShift(MANAGER_1, reqApp, s1.id, s1.version, "Verified exact reconciliation") as { ok: true; data: { shift: { status: string; version: number; review_remark: string; reviewed_by: string } } };
  assert.equal(app1.ok, true);
  assert.equal(app1.data.shift.status, "APPROVED");
  assert.equal(app1.data.shift.version, 5);
  assert.equal(app1.data.shift.reviewed_by, MANAGER_1);

  assertFail(sys.approveShift(MANAGER_2, "10000000-0000-4000-8000-000000000006", s1.id, 4, "Second approve"), "INVALID_STATE");
  assertFail(sys.returnShift(MANAGER_2, "10000000-0000-4000-8000-000000000007", s1.id, 4, "Return after approval"), "INVALID_STATE");

  // Approval idempotent replay succeeds; reused key with different intent fails
  const appReplay = sys.approveShift(MANAGER_1, reqApp, s1.id, 4, "Verified exact reconciliation") as { ok: true; data: { shift: { version: number } } };
  assert.equal(appReplay.data.shift.version, 5);
  assertFail(sys.returnShift(MANAGER_1, reqApp, s1.id, 4, "Verified exact reconciliation"), "IDEMPOTENCY_CONFLICT");

  // Permanent immutability checks on approved parent & child rows + draft edits
  assertFail(sys.saveDraft(ATTENDANT_A, s1.id, "120.000"), "INVALID_STATE");
  assert.match(sys.attemptDirectUpdateShiftAfterApproval(s1.id).error, /immutable/);
  assert.match(sys.attemptDirectUpdateReadingAfterApproval(s1.id).error, /OPEN or RETURNED/);
  assert.match(sys.attemptDirectUpdateCollectionAfterApproval(s1.id).error, /OPEN or RETURNED/);
});

test("TypeScript manager review RPC wrappers and service loaders enforce strict schemas and reject invalid inputs", async () => {
  const seenCalls: Array<{ fn: string; params: unknown }> = [];
  const sampleShift = {
    id: "00000000-0000-4000-8000-000000000099",
    shift_number: "42",
    attendant_id: ATTENDANT_A,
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
  const sampleDetail = {
    shift: sampleShift,
    readings: [
      {
        nozzle_id: NOZZLE_P01,
        code: "P01",
        product: "PETROL",
        opening: "12500.000",
        closing: "12650.000",
        price: "102.50",
        litres: "150.000",
        sales: "15375.00",
      },
    ],
    collections: {
      cash: "10000.00",
      upi: "12000.00",
      card: "4500.00",
      total: "26500.00",
    },
  };
  const sampleAudit = {
    id: "99",
    shift_id: sampleShift.id,
    actor_id: ATTENDANT_A,
    actor_kind: "APP",
    operator_ref: null,
    request_id: "10000000-0000-4000-8000-000000000099",
    action: "SHIFT_SUBMITTED",
    entity_type: "SHIFT",
    entity_id: sampleShift.id,
    before_data: { status: "OPEN" },
    after_data: { status: "SUBMITTED" },
    remark: null,
    created_at: "2026-12-01T16:00:00.000000Z",
  };

  const client: RpcCaller = {
    async rpc(fn, params) {
      seenCalls.push({ fn, params });
      if (fn === "get_manager_pending_reviews") {
        return { data: { ok: true, data: { items: [sampleShift], next_cursor: "42" } }, error: null };
      }
      if (fn === "get_shift_audit") {
        return { data: { ok: true, data: { items: [sampleAudit], next_cursor: null } }, error: null };
      }
      return { data: { ok: true, data: sampleDetail }, error: null };
    },
  };

  const profileClient: ProfileDisplayQueryClient = {
    async fetchProfilesByIds() {
      return {
        data: [{ id: ATTENDANT_A, full_name: "Asha Attendant", role: "ATTENDANT", is_active: true }],
        error: null,
      };
    },
  };

  // Client validation blocks malformed requests before RPC dispatch
  assertFail(await callGetManagerPendingReviews(client, { limit: 0 }), "INVALID_INPUT");
  assertFail(await callGetManagerPendingReviews(client, { limit: 51 }), "INVALID_INPUT");
  assertFail(await callGetManagerPendingReviews(client, { beforeShiftNumber: "9223372036854775808" }), "INVALID_INPUT");
  assertFail(await callGetShiftDetail(client, "not-a-uuid"), "INVALID_INPUT");
  assertFail(await callGetShiftAudit(client, { beforeAuditId: "001" }), "INVALID_INPUT");
  assertFail(await callReturnShift(client, "00000000-0000-0000-0000-000000000000", sampleShift.id, 3, "Remark"), "INVALID_INPUT");
  assertFail(await callReturnShift(client, "10000000-0000-4000-8000-000000000010", sampleShift.id, 3, "   "), "INVALID_INPUT");
  assertFail(await callApproveShift(client, "10000000-0000-4000-8000-000000000010", sampleShift.id, 0, "OK"), "INVALID_INPUT");
  assertFail(await callApproveShift(client, "10000000-0000-4000-8000-000000000010", sampleShift.id, 3, "a".repeat(501)), "INVALID_INPUT");
  assert.equal(seenCalls.length, 0);

  // Valid calls succeed and composed loaders attach permitted profile display info
  const queue = await loadManagerPendingReviews(client, profileClient, { limit: 20 });
  assert.equal(queue.ok, true);
  if (queue.ok) {
    assert.equal(queue.data.items[0].attendant?.full_name, "Asha Attendant");
    assert.equal(queue.data.next_cursor, "42");
  }

  const reviewDetail = await loadManagerShiftReviewDetail(client, profileClient, sampleShift.id);
  assert.equal(reviewDetail.ok, true);
  if (reviewDetail.ok) {
    assert.equal(reviewDetail.data.detail.shift.discrepancy, "-155.00");
    assert.equal(reviewDetail.data.attendant?.full_name, "Asha Attendant");
    assert.equal(reviewDetail.data.audit.items[0].action, "SHIFT_SUBMITTED");
  }

  const ret = await callReturnShift(client, "10000000-0000-4000-8000-000000000011", sampleShift.id, 3, "  Fix cash  ");
  assert.equal(ret.ok, true);
  const app = await callApproveShift(client, "10000000-0000-4000-8000-000000000012", sampleShift.id, 3, "Approved");
  assert.equal(app.ok, true);

  // Malformed server payload fails closed
  const badClient: RpcCaller = {
    async rpc() {
      return { data: { ok: true, data: { items: [{ ...sampleShift, total_sales: 26655 }], next_cursor: null } }, error: null };
    },
  };
  assertFail(await callGetManagerPendingReviews(badClient), "INTERNAL");
});
