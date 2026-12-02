import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

dns.setDefaultResultOrder('ipv4first');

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
  if ((serviceKey.startsWith('"') && serviceKey.endsWith('"')) || (serviceKey.startsWith("'") && serviceKey.endsWith("'"))) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY must not include surrounding quotes.');
  }
  if (/[\s\u0000-\u001f\u007f-\uffff]/.test(serviceKey)) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY contains invalid whitespace, control, or non-ASCII characters.');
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

export function redactSensitiveText(input, maxLen = 600) {
  let text = String(input ?? '');
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');
  text = text.replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]*)?/g, '[REDACTED_JWT]');
  text = text.replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[REDACTED_KEY]');
  text = text.replace(/(postgres(?:ql)?:\/\/[^:\s/@]+:)[^@\s/]+(@)/gi, '$1[REDACTED]$2');
  text = text.replace(/(password|apikey|service_role_key|pgpassword)\s*[:=]\s*[^\s,;}"']+/gi, '$1=[REDACTED]');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen)}...[truncated]`;
  }
  return text;
}

export function formatSafeError(err) {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return redactSensitiveText(err);

  const seen = new Set();
  const parts = [];
  let current = err;
  let depth = 0;

  while (current && typeof current === 'object' && !seen.has(current) && depth < 6) {
    seen.add(current);
    const name = current.name && current.name !== 'Error' ? `${current.name}: ` : '';
    const msg = redactSensitiveText(current.message || String(current));
    const meta = [];
    if (current.code) meta.push(`code=${current.code}`);
    if (current.errno !== undefined && current.errno !== current.code) meta.push(`errno=${current.errno}`);
    if (current.syscall) meta.push(`syscall=${current.syscall}`);
    if (current.hostname) meta.push(`host=${current.hostname}`);
    if (current.address) meta.push(`address=${current.address}`);
    if (current.port) meta.push(`port=${current.port}`);
    if (typeof current.status === 'number') meta.push(`exit=${current.status}`);
    const suffix = meta.length > 0 ? ` (${meta.join(', ')})` : '';
    parts.push(`${depth === 0 ? '' : 'cause: '}${name}${msg}${suffix}`);

    if (current.stderr) {
      const safeStderr = redactSensitiveText(current.stderr);
      if (safeStderr) parts.push(`stderr: ${safeStderr}`);
    }

    if (Array.isArray(current.errors) && current.errors.length > 0) {
      const inner = current.errors
        .slice(0, 3)
        .map((sub) => formatSafeError(sub))
        .join('; ');
      parts.push(`errors: [${inner}]`);
    }
    current = current.cause;
    depth += 1;
  }

  return parts.join(' | ');
}

export async function authAdminFetchJson({
  url,
  method = 'GET',
  serviceRoleKey,
  body = undefined,
  label = 'Auth Admin API request',
  timeoutMs = 20000,
  maxAttempts = 1,
  fetchImpl = fetch,
}) {
  const safePath = (() => {
    try {
      const u = new URL(url);
      return `${u.origin}${u.pathname}`;
    } catch {
      return '<invalid-url>';
    }
  })();

  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let res;
    try {
      res = await fetchImpl(url, {
        method,
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      lastErr = new Error(`${label} failed (${method} ${safePath}, attempt ${attempt}/${maxAttempts}): ${formatSafeError(err)}`, {
        cause: err,
      });
      if (attempt < maxAttempts) {
        continue;
      }
      throw lastErr;
    }

    const rawText = await res.text();
    if (!res.ok) {
      const rayId = res.headers?.get?.('cf-ray');
      const rayInfo = rayId ? `, cf-ray=${rayId}` : '';
      const safeBody = rawText ? redactSensitiveText(rawText) : '<empty body>';
      throw new Error(`${label} returned HTTP ${res.status} (${method} ${safePath}${rayInfo}): ${safeBody}`);
    }

    if (!rawText) return {};
    try {
      return JSON.parse(rawText);
    } catch (parseErr) {
      throw new Error(
        `${label} returned non-JSON HTTP ${res.status} (${method} ${safePath}): ${redactSensitiveText(rawText)}`,
        { cause: parseErr },
      );
    }
  }
  throw lastErr;
}

export async function listAllAuthUsersByEmail(supabaseUrl, serviceRoleKey, fetchImpl = fetch) {
  const byEmail = new Map();
  let page = 1;
  while (true) {
    const body = await authAdminFetchJson({
      url: `${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=100`,
      method: 'GET',
      serviceRoleKey,
      label: 'Failed listing Auth users',
      maxAttempts: 2,
      fetchImpl,
    });
    const users = Array.isArray(body?.users) ? body.users : [];
    for (const u of users) {
      if (u?.email) {
        byEmail.set(normalizeEmail(u.email), u);
      }
    }
    if (users.length < 100) break;
    page += 1;
  }
  return byEmail;
}

export async function createConfirmedTestAuthUser(supabaseUrl, serviceRoleKey, normalizedEmail, password, fetchImpl = fetch) {
  const body = await authAdminFetchJson({
    url: `${supabaseUrl}/auth/v1/admin/users`,
    method: 'POST',
    serviceRoleKey,
    label: `Failed creating Auth user ${normalizedEmail}`,
    maxAttempts: 1,
    fetchImpl,
    body: {
      email: normalizedEmail,
      password,
      email_confirm: true,
      app_metadata: {
        account_kind: ACCOUNT_KIND_TEST_ONLY,
        purpose: 'qa-smoke-only',
      },
      user_metadata: {},
    },
  });
  return body?.user ?? body;
}

export async function updateTestAuthUser(supabaseUrl, serviceRoleKey, userId, patch, fetchImpl = fetch) {
  const safePatch = { ...patch };
  // Never pass email or trigger confirmation/invite/recovery links
  delete safePatch.email;
  const body = await authAdminFetchJson({
    url: `${supabaseUrl}/auth/v1/admin/users/${userId}`,
    method: 'PUT',
    serviceRoleKey,
    label: `Failed updating Auth user ${userId}`,
    maxAttempts: 1,
    fetchImpl,
    body: safePatch,
  });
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
