import assert from "node:assert/strict";
import test from "node:test";
import { parseProfile, roleHome } from "../../src/lib/auth/profile";
import { getPublicConfig, PROJECT_URL } from "../../src/lib/supabase/config";
const id = "10000000-0000-4000-8000-000000000001";
const envelope = { ok: true, data: { id, full_name: "Test Operator", role: "ATTENDANT", is_active: true } };
test("active profiles accept only the verified caller and the two application roles", () => {
  assert.equal(parseProfile(envelope, id)?.role, "ATTENDANT");
  assert.equal(parseProfile({ ...envelope, data: { ...envelope.data, role: "MANAGER" } }, id)?.role, "MANAGER");
  assert.equal(roleHome("ATTENDANT"), "/attendant");
  assert.equal(roleHome("MANAGER"), "/manager");
});
test("missing, inactive, malformed, foreign, and metadata-only identities fail closed", () => {
  for (const value of [null, {}, { ok: false, code: "FORBIDDEN" }, { user_metadata: { role: "MANAGER" } },
    { ...envelope, data: { ...envelope.data, role: "ADMIN" } },
    { ...envelope, data: { ...envelope.data, is_active: false } },
    { ...envelope, data: { ...envelope.data, id: "not-a-uuid" } }]) assert.equal(parseProfile(value, id), null);
  assert.equal(parseProfile(envelope, "10000000-0000-4000-8000-000000000002"), null);
});
test("configuration rejects other projects, missing keys, and secret keys", () => {
  const oldUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const oldKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = PROJECT_URL;
    for (const key of ["", "sb_secret_example", "legacy-jwt-not-accepted"]) {
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = key;
      assert.equal(getPublicConfig(), null);
    }
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_offline_test";
    assert.ok(getPublicConfig());
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://other.supabase.co";
    assert.equal(getPublicConfig(), null);
  } finally {
    if (oldUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY; else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = oldKey;
  }
});
