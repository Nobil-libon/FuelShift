import http from "node:http";
import { spawn } from "node:child_process";

const MOCK_PORT = 54321;
const NEXT_PORT = 3101;

const MANAGER_ID = "52c63a3e-d751-4f9f-bfbb-a29def0d042b";
const ATT1_ID = "74554d41-1616-4e8a-8e51-78fd794c4235";
const ATT2_ID = "6860ea5e-be0f-4472-886a-44695d710e07";
const SHIFT1_ID = "11111111-1111-4111-8111-111111111111";
const SHIFT2_ID = "22222222-2222-4222-8222-222222222222";
const SHIFT3_ID = "33333333-3333-4333-8333-333333333333";

function istToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shiftDate(dateStr, delta) {
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

const TODAY_IST = istToday();
const YESTERDAY_IST = shiftDate(TODAY_IST, -1);

function makeJwt(sub, email) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ sub, email, role: "authenticated", aud: "authenticated", exp: 2000000000 }),
  ).toString("base64url");
  return `${header}.${payload}.mock-sig`;
}

const USERS = {
  "manager1@example.com": { id: MANAGER_ID, full_name: "[TEST] Manager 1", role: "MANAGER" },
  "attendant1@example.com": { id: ATT1_ID, full_name: "[TEST] Attendant 1", role: "ATTENDANT" },
  "attendant2@example.com": { id: ATT2_ID, full_name: "[TEST] Attendant 2", role: "ATTENDANT" },
};

const USERS_BY_ID = Object.fromEntries(
  Object.entries(USERS).map(([email, u]) => [u.id, { ...u, email }]),
);

function authFromReq(req) {
  const auth = req.headers.authorization || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token || token.split(".").length < 2) return null;
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    return USERS_BY_ID[payload.sub] ?? null;
  } catch {
    return null;
  }
}

const MANY_READINGS = Array.from({ length: 30 }, (_, idx) => {
  const isPetrol = idx % 2 === 0;
  return {
    nozzle_id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(idx + 1).padStart(12, "0")}`,
    code: `${isPetrol ? "P" : "D"}${String(idx + 1).padStart(2, "0")}`,
    product: isPetrol ? "PETROL" : "DIESEL",
    opening: "1000.000",
    closing: "1010.000",
    price: isPetrol ? "102.50" : "94.00",
    litres: "10.000",
    sales: isPetrol ? "1025.00" : "940.00",
  };
});

const SHIFT_SUMMARIES = {
  [SHIFT1_ID]: {
    id: SHIFT1_ID,
    shift_number: "12",
    attendant_id: ATT1_ID,
    status: "APPROVED",
    version: 4,
    opened_at: "2026-12-03T01:00:00.000000Z",
    submitted_at: "2026-12-03T03:00:00.000000Z",
    reviewed_at: "2026-12-03T03:30:00.000000Z",
    reviewed_by: MANAGER_ID,
    review_remark: "Verified cash and meter totals cleanly.",
    threshold: "100.00",
    total_sales: "29475.00",
    total_collections: "29475.00",
    discrepancy: "0.00",
    flagged: false,
    updated_at: "2026-12-03T03:30:00.000000Z",
  },
  [SHIFT2_ID]: {
    id: SHIFT2_ID,
    shift_number: "11",
    attendant_id: ATT1_ID,
    status: "APPROVED",
    version: 3,
    opened_at: "2026-12-03T00:00:00.000000Z",
    submitted_at: "2026-12-03T00:30:00.000000Z",
    reviewed_at: "2026-12-03T00:45:00.000000Z",
    reviewed_by: MANAGER_ID,
    review_remark: "Exact day opening check.",
    threshold: "100.00",
    total_sales: "10000.00",
    total_collections: "9950.00",
    discrepancy: "-50.00",
    flagged: false,
    updated_at: "2026-12-03T00:45:00.000000Z",
  },
  [SHIFT3_ID]: {
    id: SHIFT3_ID,
    shift_number: "13",
    attendant_id: ATT2_ID,
    status: "SUBMITTED",
    version: 2,
    opened_at: "2026-12-03T04:00:00.000000Z",
    submitted_at: "2026-12-03T04:30:00.000000Z",
    reviewed_at: null,
    reviewed_by: null,
    review_remark: null,
    threshold: "100.00",
    total_sales: "5000.00",
    total_collections: "4500.00",
    discrepancy: "-500.00",
    flagged: true,
    updated_at: "2026-12-03T04:30:00.000000Z",
  },
};

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${MOCK_PORT}`);
  const body = await readBody(req);

  if (url.pathname === "/auth/v1/health") {
    return sendJson(res, 200, { version: "mock-gotrue" });
  }
  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
    const email = String(body.email || "").toLowerCase();
    const u = USERS[email];
    if (!u || body.password !== "StretchPass!2026") {
      return sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
    }
    const token = makeJwt(u.id, email);
    return sendJson(res, 200, {
      access_token: token,
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "mock-refresh",
      user: { id: u.id, email, aud: "authenticated", role: "authenticated" },
    });
  }
  if (url.pathname === "/auth/v1/user") {
    const caller = authFromReq(req);
    if (!caller) return sendJson(res, 401, { message: "Invalid JWT" });
    return sendJson(res, 200, { id: caller.id, email: caller.email, aud: "authenticated", role: "authenticated" });
  }
  if (url.pathname === "/auth/v1/logout") {
    return sendJson(res, 204, {});
  }

  if (url.pathname === "/rest/v1/profiles") {
    const caller = authFromReq(req);
    if (!caller || caller.role !== "MANAGER") return sendJson(res, 200, []);
    return sendJson(
      res,
      200,
      Object.values(USERS).map((u) => ({ id: u.id, full_name: u.full_name, role: u.role, is_active: true })),
    );
  }

  if (url.pathname.startsWith("/rest/v1/rpc/")) {
    const fn = url.pathname.slice("/rest/v1/rpc/".length);
    const caller = authFromReq(req);
    if (!caller) return sendJson(res, 200, { ok: false, code: "UNAUTHENTICATED", message: "Authentication required" });

    if (fn === "get_my_profile") {
      return sendJson(res, 200, { ok: true, data: { id: caller.id, full_name: caller.full_name, role: caller.role, is_active: true } });
    }
    if (fn === "get_dashboard") {
      if (caller.role === "MANAGER") {
        return sendJson(res, 200, {
          ok: true,
          data: {
            role: "MANAGER",
            current_shift: SHIFT_SUMMARIES[SHIFT3_ID],
            pending_count: 1,
            active_nozzle_count: 4,
            settings: { id: 1, discrepancy_threshold: "100.00", updated_by: MANAGER_ID, updated_at: "2026-12-03T00:00:00.000000Z" },
          },
        });
      }
      return sendJson(res, 200, {
        ok: true,
        data: { role: "ATTENDANT", current_shift: null, recent: [SHIFT_SUMMARIES[SHIFT1_ID]], available: false },
      });
    }
    if (fn === "get_shift_history") {
      const items =
        caller.role === "MANAGER"
          ? [SHIFT_SUMMARIES[SHIFT3_ID], SHIFT_SUMMARIES[SHIFT1_ID], SHIFT_SUMMARIES[SHIFT2_ID]]
          : caller.id === ATT1_ID
            ? [SHIFT_SUMMARIES[SHIFT1_ID], SHIFT_SUMMARIES[SHIFT2_ID]]
            : [SHIFT_SUMMARIES[SHIFT3_ID]];
      return sendJson(res, 200, { ok: true, data: { items, next_cursor: null } });
    }
    if (fn === "get_manager_pending_reviews") {
      if (caller.role !== "MANAGER") return sendJson(res, 200, { ok: false, code: "FORBIDDEN", message: "Access denied" });
      return sendJson(res, 200, { ok: true, data: { items: [SHIFT_SUMMARIES[SHIFT3_ID]], next_cursor: null } });
    }
    if (fn === "get_manager_daily_summary") {
      if (caller.role !== "MANAGER") return sendJson(res, 200, { ok: false, code: "FORBIDDEN", message: "Access denied" });
      const date = body.p_date || TODAY_IST;
      if (date === TODAY_IST) {
        return sendJson(res, 200, {
          ok: true,
          data: {
            date,
            timezone: "Asia/Kolkata",
            day_start_utc: "2026-12-02T18:30:00.000000Z",
            day_end_utc: "2026-12-03T18:30:00.000000Z",
            counts: { total: 3, approved: 2, submitted: 1, returned: 0, open: 0, unapproved: 1 },
            approved_totals: {
              petrol_litres: "250.000",
              petrol_sales: "25625.00",
              diesel_litres: "147.340",
              diesel_sales: "13850.00",
              total_litres: "397.340",
              total_sales: "39475.00",
              cash: "15000.00",
              upi: "14425.00",
              card: "10000.00",
              total_collections: "39425.00",
              total_discrepancy: "-50.00",
              flagged_count: 0,
            },
            shifts: [
              { shift: SHIFT_SUMMARIES[SHIFT3_ID], attendant_name: "[TEST] Attendant 2", included_in_approved_totals: false },
              { shift: SHIFT_SUMMARIES[SHIFT1_ID], attendant_name: "[TEST] Attendant 1", included_in_approved_totals: true },
              { shift: SHIFT_SUMMARIES[SHIFT2_ID], attendant_name: "[TEST] Attendant 1", included_in_approved_totals: true },
            ],
            shifts_truncated: false,
          },
        });
      }
      return sendJson(res, 200, {
        ok: true,
        data: {
          date: date === YESTERDAY_IST ? YESTERDAY_IST : date,
          timezone: "Asia/Kolkata",
          day_start_utc: "2026-12-01T18:30:00.000000Z",
          day_end_utc: "2026-12-02T18:30:00.000000Z",
          counts: { total: 0, approved: 0, submitted: 0, returned: 0, open: 0, unapproved: 0 },
          approved_totals: {
            petrol_litres: "0.000",
            petrol_sales: "0.00",
            diesel_litres: "0.000",
            diesel_sales: "0.00",
            total_litres: "0.000",
            total_sales: "0.00",
            cash: "0.00",
            upi: "0.00",
            card: "0.00",
            total_collections: "0.00",
            total_discrepancy: "0.00",
            flagged_count: 0,
          },
          shifts: [],
          shifts_truncated: false,
        },
      });
    }
    if (fn === "get_shift_detail") {
      const s = SHIFT_SUMMARIES[body.p_id];
      if (!s || (caller.role !== "MANAGER" && s.attendant_id !== caller.id)) {
        return sendJson(res, 200, { ok: false, code: "NOT_FOUND", message: "Shift not found" });
      }
      return sendJson(res, 200, {
        ok: true,
        data: {
          shift: s,
          readings: MANY_READINGS,
          collections: { cash: "15000.00", upi: "10000.00", card: "4475.00", total: "29475.00" },
        },
      });
    }
    if (fn === "get_shift_audit") {
      const s = SHIFT_SUMMARIES[body.p_shift_id];
      if (!s || (caller.role !== "MANAGER" && s.attendant_id !== caller.id)) {
        return sendJson(res, 200, { ok: false, code: "NOT_FOUND", message: "Shift not found" });
      }
      return sendJson(res, 200, {
        ok: true,
        data: {
          items: [
            {
              id: "101",
              shift_id: s.id,
              actor_id: s.attendant_id,
              actor_kind: "APP",
              operator_ref: null,
              request_id: "dddddddd-dddd-4ddd-8ddd-000000000101",
              action: "SHIFT_APPROVED",
              entity_type: "SHIFT",
              entity_id: s.id,
              before_data: null,
              after_data: null,
              remark: "Verified cash and meter totals cleanly.",
              created_at: "2026-12-03T03:30:00.000000Z",
            },
          ],
          next_cursor: null,
        },
      });
    }
  }

  sendJson(res, 404, { message: `Unhandled mock route: ${url.pathname}` });
});

server.listen(MOCK_PORT, "127.0.0.1", () => {
  const nextProc = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(NEXT_PORT)],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        NODE_ENV: "development",
        NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_local_stretch_test",
        NEXT_PUBLIC_FUELSHIFT_ALLOW_LOCAL_QA: "1",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  );
  const shutdown = () => {
    nextProc.kill();
    server.close();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  nextProc.on("exit", (code) => {
    server.close();
    process.exit(code ?? 0);
  });
});
