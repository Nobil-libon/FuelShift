import assert from "node:assert/strict";
import test from "node:test";
import { loadManagerShiftReviewDetail } from "../../src/lib/rpc/shift-review";
import type { RpcCaller } from "../../src/lib/rpc/envelope";

const id = "11111111-1111-4111-8111-111111111111";
const attendantId = "22222222-2222-4222-8222-222222222222";
const detail = {
  shift: {
    id, attendant_id: attendantId, shift_number: "1", status: "SUBMITTED", version: 3,
    opened_at: "2026-12-02T00:00:00Z", submitted_at: "2026-12-02T01:00:00Z",
    reviewed_at: null, reviewed_by: null, review_remark: null, threshold: "100.00",
    total_sales: "10.00", total_collections: "10.00", discrepancy: "0.00", flagged: false,
    updated_at: "2026-12-02T01:00:00Z",
  },
  readings: [], collections: { cash: "10.00", upi: "0.00", card: "0.00", total: "10.00" },
};

test("review display lookup starts while audit is pending, with unchanged DTO and error semantics", async () => {
  let resolveAudit!: (value: { data: unknown; error: null }) => void;
  let resolveProfilesStarted!: () => void;
  const profilesStarted = new Promise<void>(resolve => { resolveProfilesStarted = resolve; });
  const audit = new Promise<{ data: unknown; error: null }>(resolve => { resolveAudit = resolve; });
  const calls: string[] = [];
  const client: RpcCaller = { async rpc(fn) {
    calls.push(fn);
    if (fn === "get_shift_detail") return { data: { ok: true, data: detail }, error: null };
    return audit;
  } };
  const result = loadManagerShiftReviewDetail(client, { async fetchProfilesByIds(ids) {
    assert.deepEqual(ids, [attendantId]);
    assert.deepEqual(calls, ["get_shift_detail", "get_shift_audit"]);
    resolveProfilesStarted();
    return { data: [{ id: attendantId, full_name: "Attendant", role: "ATTENDANT", is_active: true }], error: null };
  } }, id);
  // A serial implementation cannot start this lookup until audit resolves.
  await profilesStarted;
  resolveAudit({ data: { ok: true, data: { items: [], next_cursor: null } }, error: null });
  const response = await result;
  assert.ok(response.ok);
  assert.deepEqual(response.data.detail, detail);
  assert.equal(response.data.attendant?.full_name, "Attendant");
  assert.deepEqual(response.data.audit, { items: [], next_cursor: null });
});

test("failed review detail stops follow-up reads and failed audit never returns partial sensitive data", async () => {
  const denied = { ok: false, code: "NOT_FOUND", message: "Shift not found" };
  let profileCalls = 0;
  const profiles = { async fetchProfilesByIds() { profileCalls++; return { data: [], error: null }; } };
  const calls: string[] = [];
  const client: RpcCaller = { async rpc(fn) { calls.push(fn); return { data: denied, error: null }; } };
  assert.deepEqual(await loadManagerShiftReviewDetail(client, profiles, id), denied);
  assert.deepEqual(calls, ["get_shift_detail"]);
  assert.equal(profileCalls, 0);
  const auditFailure: RpcCaller = { async rpc(fn) {
    return { data: fn === "get_shift_detail" ? { ok: true, data: detail } : denied, error: null };
  } };
  assert.deepEqual(await loadManagerShiftReviewDetail(auditFailure, profiles, id), denied);
});
