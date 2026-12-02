import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ACCOUNT_KIND_TEST_ONLY = 'TEST_ONLY';
export const TEST_NAME_PREFIX = '[TEST] ';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_CLI_ARG_RE = /^[A-Za-z0-9_.:/@-]+$/;

export const TEST_ACCOUNTS = Object.freeze([
  Object.freeze({ email: 'manager1@example.com', fullName: '[TEST] Manager 1', role: 'MANAGER' }),
  Object.freeze({ email: 'manager2@example.com', fullName: '[TEST] Manager 2', role: 'MANAGER' }),
  Object.freeze({ email: 'attendant1@example.com', fullName: '[TEST] Attendant 1', role: 'ATTENDANT' }),
  Object.freeze({ email: 'attendant2@example.com', fullName: '[TEST] Attendant 2', role: 'ATTENDANT' }),
  Object.freeze({ email: 'attendant3@example.com', fullName: '[TEST] Attendant 3', role: 'ATTENDANT' }),
]);

export function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

export function getNormalizedTestAccounts() {
  return TEST_ACCOUNTS.map((acc) => ({
    ...acc,
    normalizedEmail: normalizeEmail(acc.email),
  }));
}

export function parseCliArgs(argv) {
  const opts = {
    confirmProject: '',
    operator: '',
    workdir: 'tmp/local-supabase',
    remoteDb: '',
    allowHostedTestAccounts: false,
    rotatePasswords: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--confirm-project') {
      opts.confirmProject = argv[++i] ?? '';
    } else if (arg === '--operator') {
      opts.operator = argv[++i] ?? '';
    } else if (arg === '--workdir') {
      opts.workdir = argv[++i] ?? '';
    } else if (arg === '--remote-db') {
      opts.remoteDb = argv[++i] ?? '';
    } else if (arg === '--allow-hosted-test-accounts') {
      opts.allowHostedTestAccounts = true;
    } else if (arg === '--rotate-passwords') {
      opts.rotatePasswords = true;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  return opts;
}

export function validateOperatorRef(operatorRef) {
  const trimmed = String(operatorRef ?? '').trim();
  if (trimmed.length < 1 || trimmed.length > 120 || /[\r\n]/.test(trimmed)) {
    throw new Error('--operator must be a single-line non-empty string (1..120 chars).');
  }
  return trimmed;
}

export function validateProjectTarget({ supabaseUrl, confirmProject, workdir, remoteDb, allowHostedTestAccounts }) {
  const urlStr = String(supabaseUrl ?? '').trim();
  if (!urlStr) {
    throw new Error('SUPABASE_URL environment variable is required.');
  }
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error('SUPABASE_URL is not a valid URL.');
  }

  const confirmed = String(confirmProject ?? '').trim();
  if (!confirmed) {
    throw new Error('--confirm-project <ref> is required.');
  }

  const isLocal =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
    parsed.port === '54321';

  if (isLocal) {
    const expectedLocalRef = path.basename(workdir || 'local-supabase');
    if (confirmed !== expectedLocalRef && confirmed !== 'local-supabase') {
      throw new Error(
        `Project confirmation mismatch for local SUPABASE_URL: expected "${expectedLocalRef}", got "${confirmed}".`,
      );
    }
    if (!SAFE_CLI_ARG_RE.test(workdir)) {
      throw new Error('Invalid --workdir path characters.');
    }
    return { mode: 'local', projectRef: confirmed, supabaseUrl: parsed.origin };
  }

  if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.supabase.co')) {
    const hostedRef = parsed.hostname.slice(0, -'.supabase.co'.length);
    if (!hostedRef || confirmed !== hostedRef) {
      throw new Error(
        `Project confirmation mismatch: SUPABASE_URL host ref is "${hostedRef}", got --confirm-project "${confirmed}".`,
      );
    }
    if (!allowHostedTestAccounts) {
      throw new Error(
        'Hosted Supabase target requires explicit --allow-hosted-test-accounts confirmation.',
      );
    }
    if (remoteDb) {
      const dbUrl = new URL(remoteDb);
      if (dbUrl.password) {
        throw new Error('Do not embed DB passwords in --remote-db; use transient PGPASSWORD env var.');
      }
      if (!SAFE_CLI_ARG_RE.test(remoteDb)) {
        throw new Error('Invalid --remote-db characters.');
      }
    }
    return { mode: 'remote', projectRef: hostedRef, supabaseUrl: parsed.origin };
  }

  throw new Error(`Unsupported SUPABASE_URL host/protocol: ${parsed.origin}`);
}

export function assertNoClientSecretExposure(env) {
  for (const [key, val] of Object.entries(env)) {
    if (key.startsWith('NEXT_PUBLIC_') && /SERVICE_ROLE|DB_PASSWORD|PGPASSWORD/i.test(key) && val) {
      throw new Error(`SECURITY VIOLATION: Client-exposed env var ${key} must never be set.`);
    }
  }
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!serviceKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY environment variable is required.');
  }
  return serviceKey;
}

const PW_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PW_LOWER = 'abcdefghijkmnopqrstuvwxyz';
const PW_DIGITS = '23456789';
const PW_SYMBOLS = '!@#$%^&*()-_=+[]{}';
const PW_ALL = `${PW_UPPER}${PW_LOWER}${PW_DIGITS}${PW_SYMBOLS}`;

export function generateUniquePassword(length = 24) {
  if (!Number.isInteger(length) || length < 20) {
    throw new Error('Generated password length must be an integer >= 20.');
  }
  const chars = [
    PW_UPPER[crypto.randomInt(PW_UPPER.length)],
    PW_LOWER[crypto.randomInt(PW_LOWER.length)],
    PW_DIGITS[crypto.randomInt(PW_DIGITS.length)],
    PW_SYMBOLS[crypto.randomInt(PW_SYMBOLS.length)],
  ];
  while (chars.length < length) {
    chars.push(PW_ALL[crypto.randomInt(PW_ALL.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export function assertIsTestOnlyAuthUser(user, expectedNormalizedEmail) {
  if (!user || !UUID_RE.test(String(user.id ?? ''))) {
    throw new Error(`Invalid Auth user record for ${expectedNormalizedEmail}.`);
  }
  if (normalizeEmail(user.email) !== expectedNormalizedEmail) {
    throw new Error(`Auth user email mismatch for ${expectedNormalizedEmail}.`);
  }
  if (user.app_metadata?.account_kind !== ACCOUNT_KIND_TEST_ONLY) {
    throw new Error(
      `SAFETY ABORT: Existing Auth account ${expectedNormalizedEmail} (${user.id}) does not carry app_metadata.account_kind=${ACCOUNT_KIND_TEST_ONLY}. Refusing to overwrite a non-test account.`,
    );
  }
}

export function sqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function sqlUuid(value) {
  if (!UUID_RE.test(String(value))) {
    throw new Error(`Invalid UUID literal: ${value}`);
  }
  return `'${String(value).toLowerCase()}'::pg_catalog.uuid`;
}

export function buildSupabaseDbQueryArgs({ mode, projectRef, workdir, remoteDb, sqlFile, readOnly }) {
  const args = ['db', 'query'];
  if (mode === 'local') {
    args.push('--workdir', workdir);
  } else {
    args.push('--remote', remoteDb || projectRef, '--yes');
  }
  if (readOnly) {
    args.push('--read-only');
  }
  args.push('--file', sqlFile, '-o', 'json');
  return args;
}

export function runSqlViaSupabaseCli({ mode, projectRef, workdir, remoteDb, sql, readOnly = false }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuelshift-admin-'));
  const sqlFile = path.join(tmpDir, 'query.sql');
  fs.writeFileSync(sqlFile, sql, { encoding: 'utf8', mode: 0o600 });
  try {
    const bin = process.platform === 'win32' ? 'supabase.cmd' : 'supabase';
    const args = buildSupabaseDbQueryArgs({ mode, projectRef, workdir, remoteDb, sqlFile, readOnly });
    const raw = execFileSync(bin, args, {
      encoding: 'utf8',
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const jsonStart = raw.indexOf('{');
    const jsonEnd = raw.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd < jsonStart) return { rows: [] };
    return JSON.parse(raw.slice(jsonStart, jsonEnd + 1));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function listAllAuthUsersByEmail(supabaseUrl, serviceRoleKey) {
  const byEmail = new Map();
  let page = 1;
  while (true) {
    const res = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=1000`, {
      method: 'GET',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
    });
    if (!res.ok) {
      throw new Error(`Failed listing Auth users (HTTP ${res.status}): ${await res.text()}`);
    }
    const body = await res.json();
    const users = Array.isArray(body?.users) ? body.users : [];
    for (const u of users) {
      if (u?.email) {
        byEmail.set(normalizeEmail(u.email), u);
      }
    }
    if (users.length < 1000) break;
    page += 1;
  }
  return byEmail;
}

export async function createConfirmedTestAuthUser(supabaseUrl, serviceRoleKey, normalizedEmail, password) {
  const res = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: normalizedEmail,
      password,
      email_confirm: true,
      app_metadata: {
        account_kind: ACCOUNT_KIND_TEST_ONLY,
        purpose: 'qa-smoke-only',
      },
      user_metadata: {},
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed creating Auth user ${normalizedEmail} (HTTP ${res.status}): ${await res.text()}`);
  }
  const body = await res.json();
  return body?.user ?? body;
}

export async function updateTestAuthUser(supabaseUrl, serviceRoleKey, userId, patch) {
  const safePatch = { ...patch };
  // Never pass email or trigger confirmation/invite/recovery links
  delete safePatch.email;
  const res = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
    method: 'PUT',
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(safePatch),
  });
  if (!res.ok) {
    throw new Error(`Failed updating Auth user ${userId} (HTTP ${res.status}): ${await res.text()}`);
  }
  const body = await res.json();
  return body?.user ?? body;
}

export function deterministicAuditRequestId(seed) {
  const hash = crypto.createHash('sha256').update(seed).digest();
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  if (uuid === '00000000-0000-0000-0000-000000000000') {
    return crypto.randomUUID();
  }
  return uuid;
}
