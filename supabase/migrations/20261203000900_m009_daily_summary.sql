-- M009: Manager daily shift summary & product sales aggregation RPC.
-- Target: FuelShift / myejcmouwulpsmwvbbcz. Forward-only migration (do not modify M001-M008).
-- Executes as a single implicit transaction under postgres via Supabase CLI extended-query batch.
-- Preserves all M001-M008 invariants: dedicated NOLOGIN/NOINHERIT/NOBYPASSRLS function owner,
-- empty fixed search_path, Option A owner membership, JWT claim expression without Auth schema dependency,
-- MANAGER-only authorization, Asia/Kolkata station day boundaries, and approved-only financial totals.

DO $$
BEGIN
  IF current_user <> 'postgres' OR session_user <> 'postgres' THEN
    RAISE EXCEPTION 'M009 requires postgres as migration creator';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fuelshift_rpc_owner')
     OR pg_catalog.to_regclass('public.profiles') IS NULL
     OR pg_catalog.to_regclass('public.shifts') IS NULL
     OR pg_catalog.to_regclass('public.shift_readings') IS NULL
     OR pg_catalog.to_regclass('public.shift_collections') IS NULL
     OR pg_catalog.to_regprocedure('private.active_role()') IS NULL
     OR pg_catalog.to_regprocedure('private.iso_utc(timestamptz)') IS NULL
     OR pg_catalog.to_regprocedure('private.shift_summary_dto(public.shifts)') IS NULL THEN
    RAISE EXCEPTION 'M001-M008 foundation objects missing; cannot apply M009';
  END IF;
  IF pg_catalog.to_regprocedure('public.get_manager_daily_summary(text)') IS NOT NULL THEN
    RAISE EXCEPTION 'M009 target RPC public.get_manager_daily_summary(text) already exists; manual review required';
  END IF;
END $$;

-- Read index supporting bounded Asia/Kolkata day-range scans on shifts.
CREATE INDEX IF NOT EXISTS idx_shifts_opened_at_desc
  ON public.shifts (opened_at DESC, shift_number DESC);

-- Temporary installation privileges for function ownership transfer; all removed below.
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public TO fuelshift_rpc_owner;

-- Manager-only daily shift summary and Petrol/Diesel breakdown for a single Asia/Kolkata calendar date.
-- Counts track all statuses on that date; approved_totals strictly aggregates status = 'APPROVED' shifts.
CREATE FUNCTION public.get_manager_daily_summary(
  p_date text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_date pg_catalog.date;
  v_start_utc timestamptz;
  v_end_utc timestamptz;
  v_total_shifts pg_catalog.int4 := 0;
  v_approved_count pg_catalog.int4 := 0;
  v_submitted_count pg_catalog.int4 := 0;
  v_returned_count pg_catalog.int4 := 0;
  v_open_count pg_catalog.int4 := 0;
  v_flagged_count pg_catalog.int4 := 0;
  v_petrol_litres pg_catalog.numeric(20,3) := 0.000;
  v_petrol_sales pg_catalog.numeric(20,2) := 0.00;
  v_diesel_litres pg_catalog.numeric(20,3) := 0.000;
  v_diesel_sales pg_catalog.numeric(20,2) := 0.00;
  v_total_sales pg_catalog.numeric(20,2) := 0.00;
  v_cash pg_catalog.numeric(20,2) := 0.00;
  v_upi pg_catalog.numeric(20,2) := 0.00;
  v_card pg_catalog.numeric(20,2) := 0.00;
  v_total_collections pg_catalog.numeric(20,2) := 0.00;
  v_total_discrepancy pg_catalog.numeric(20,2) := 0.00;
  v_shifts jsonb := '[]'::pg_catalog.jsonb;
  v_truncated pg_catalog.bool := false;
  v_row_count pg_catalog.int4 := 0;
  v_rec record;
BEGIN
  v_actor_id := (
    COALESCE(
      NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
      NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
    )::pg_catalog.uuid
  );
  IF v_actor_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'UNAUTHENTICATED', 'message', 'Authentication required');
  END IF;

  v_actor_role := private.active_role();
  IF v_actor_role IS NULL OR v_actor_role <> 'MANAGER'::public.role THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Access denied');
  END IF;

  IF p_date IS NULL THEN
    v_date := (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::pg_catalog.date;
  ELSE
    IF p_date ~ '[\r\n]' OR p_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Date must use YYYY-MM-DD format');
    END IF;
    BEGIN
      v_date := p_date::pg_catalog.date;
    EXCEPTION WHEN others THEN
      v_date := NULL;
    END;
    IF v_date IS NULL OR pg_catalog.to_char(v_date, 'YYYY-MM-DD') <> p_date THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Valid calendar date (YYYY-MM-DD) is required');
    END IF;
  END IF;

  v_start_utc := (v_date::pg_catalog.timestamp AT TIME ZONE 'Asia/Kolkata');
  v_end_utc := ((v_date + 1)::pg_catalog.timestamp AT TIME ZONE 'Asia/Kolkata');

  -- 1. Shift status counts (all statuses) + approved-only shift financial totals.
  SELECT
    pg_catalog.count(*)::pg_catalog.int4,
    pg_catalog.count(*) FILTER (WHERE s.status = 'APPROVED'::public.status)::pg_catalog.int4,
    pg_catalog.count(*) FILTER (WHERE s.status = 'SUBMITTED'::public.status)::pg_catalog.int4,
    pg_catalog.count(*) FILTER (WHERE s.status = 'RETURNED'::public.status)::pg_catalog.int4,
    pg_catalog.count(*) FILTER (WHERE s.status = 'OPEN'::public.status)::pg_catalog.int4,
    pg_catalog.count(*) FILTER (
      WHERE s.status = 'APPROVED'::public.status AND s.is_discrepancy_flagged IS TRUE
    )::pg_catalog.int4,
    COALESCE(
      pg_catalog.sum(s.total_sales) FILTER (WHERE s.status = 'APPROVED'::public.status),
      0.00
    )::pg_catalog.numeric(20,2),
    COALESCE(
      pg_catalog.sum(s.total_collections) FILTER (WHERE s.status = 'APPROVED'::public.status),
      0.00
    )::pg_catalog.numeric(20,2),
    COALESCE(
      pg_catalog.sum(s.discrepancy) FILTER (WHERE s.status = 'APPROVED'::public.status),
      0.00
    )::pg_catalog.numeric(20,2)
  INTO
    v_total_shifts,
    v_approved_count,
    v_submitted_count,
    v_returned_count,
    v_open_count,
    v_flagged_count,
    v_total_sales,
    v_total_collections,
    v_total_discrepancy
  FROM public.shifts AS s
  WHERE s.opened_at >= v_start_utc
    AND s.opened_at < v_end_utc;

  -- 2. Approved-only collection channels (1:1 per shift, separate from readings to avoid join fan-out).
  SELECT
    COALESCE(pg_catalog.sum(sc.cash), 0.00)::pg_catalog.numeric(20,2),
    COALESCE(pg_catalog.sum(sc.upi), 0.00)::pg_catalog.numeric(20,2),
    COALESCE(pg_catalog.sum(sc.card), 0.00)::pg_catalog.numeric(20,2)
  INTO
    v_cash,
    v_upi,
    v_card
  FROM public.shifts AS s
  JOIN public.shift_collections AS sc ON sc.shift_id = s.id
  WHERE s.opened_at >= v_start_utc
    AND s.opened_at < v_end_utc
    AND s.status = 'APPROVED'::public.status;

  -- 3. Approved-only Petrol and Diesel litres + INR from persisted generated shift_readings columns.
  SELECT
    COALESCE(
      pg_catalog.sum(sr.litres_sold) FILTER (WHERE sr.product_snapshot = 'PETROL'::public.product),
      0.000
    )::pg_catalog.numeric(20,3),
    COALESCE(
      pg_catalog.sum(sr.sales_amount) FILTER (WHERE sr.product_snapshot = 'PETROL'::public.product),
      0.00
    )::pg_catalog.numeric(20,2),
    COALESCE(
      pg_catalog.sum(sr.litres_sold) FILTER (WHERE sr.product_snapshot = 'DIESEL'::public.product),
      0.000
    )::pg_catalog.numeric(20,3),
    COALESCE(
      pg_catalog.sum(sr.sales_amount) FILTER (WHERE sr.product_snapshot = 'DIESEL'::public.product),
      0.00
    )::pg_catalog.numeric(20,2)
  INTO
    v_petrol_litres,
    v_petrol_sales,
    v_diesel_litres,
    v_diesel_sales
  FROM public.shifts AS s
  JOIN public.shift_readings AS sr ON sr.shift_id = s.id
  WHERE s.opened_at >= v_start_utc
    AND s.opened_at < v_end_utc
    AND s.status = 'APPROVED'::public.status;

  -- 4. Shifts belonging to the selected Asia/Kolkata date (capped at 200 detail rows; totals remain exact).
  FOR v_rec IN
    SELECT
      private.shift_summary_dto(s) AS shift_dto,
      att.full_name AS attendant_name,
      (s.status = 'APPROVED'::public.status) AS included_in_approved_totals
    FROM public.shifts AS s
    LEFT JOIN public.profiles AS att ON att.id = s.attendant_id
    WHERE s.opened_at >= v_start_utc
      AND s.opened_at < v_end_utc
    ORDER BY s.shift_number DESC
    LIMIT 201
  LOOP
    v_row_count := v_row_count + 1;
    IF v_row_count <= 200 THEN
      v_shifts := v_shifts || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'shift', v_rec.shift_dto,
          'attendant_name', v_rec.attendant_name,
          'included_in_approved_totals', v_rec.included_in_approved_totals
        )
      );
    ELSE
      v_truncated := true;
    END IF;
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'data', pg_catalog.jsonb_build_object(
      'date', pg_catalog.to_char(v_date, 'YYYY-MM-DD'),
      'timezone', 'Asia/Kolkata',
      'day_start_utc', private.iso_utc(v_start_utc),
      'day_end_utc', private.iso_utc(v_end_utc),
      'counts', pg_catalog.jsonb_build_object(
        'total', v_total_shifts,
        'approved', v_approved_count,
        'submitted', v_submitted_count,
        'returned', v_returned_count,
        'open', v_open_count,
        'unapproved', (v_submitted_count + v_returned_count + v_open_count)
      ),
      'approved_totals', pg_catalog.jsonb_build_object(
        'petrol_litres', v_petrol_litres::text,
        'petrol_sales', v_petrol_sales::text,
        'diesel_litres', v_diesel_litres::text,
        'diesel_sales', v_diesel_sales::text,
        'total_litres', (v_petrol_litres + v_diesel_litres)::pg_catalog.numeric(20,3)::text,
        'total_sales', v_total_sales::text,
        'cash', v_cash::text,
        'upi', v_upi::text,
        'card', v_card::text,
        'total_collections', v_total_collections::text,
        'total_discrepancy', v_total_discrepancy::text,
        'flagged_count', v_flagged_count
      ),
      'shifts', v_shifts,
      'shifts_truncated', v_truncated
    )
  );
END
$$;

REVOKE ALL ON FUNCTION public.get_manager_daily_summary(text) FROM PUBLIC, anon, authenticated, service_role;
ALTER FUNCTION public.get_manager_daily_summary(text) OWNER TO fuelshift_rpc_owner;

REVOKE CREATE ON SCHEMA public FROM fuelshift_rpc_owner;

-- Scoped owner role switch to grant EXECUTE strictly to authenticated, preserving M001/M008 invariants.
SET ROLE fuelshift_rpc_owner;

DO $$
BEGIN
  IF current_user <> 'fuelshift_rpc_owner' OR session_user <> 'postgres' THEN
    RAISE EXCEPTION 'M009 failed to switch active role to fuelshift_rpc_owner (current_user=%, session_user=%)', current_user, session_user;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.get_manager_daily_summary(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_manager_daily_summary(text) TO authenticated;

RESET ROLE;
REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;

DO $$
BEGIN
  IF current_user <> 'postgres' OR session_user <> 'postgres' THEN
    RAISE EXCEPTION 'M009 failed to restore role to postgres (current_user=%, session_user=%)', current_user, session_user;
  END IF;

  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_auth_members m
      JOIN pg_catalog.pg_roles r ON r.oid = m.roleid
      WHERE r.rolname = 'fuelshift_rpc_owner') <> 1
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_auth_members m
       JOIN pg_catalog.pg_roles r ON r.oid = m.roleid
       JOIN pg_catalog.pg_roles member_role ON member_role.oid = m.member
       JOIN pg_catalog.pg_roles grantor_role ON grantor_role.oid = m.grantor
       WHERE r.rolname = 'fuelshift_rpc_owner'
         AND member_role.rolname = 'postgres'
         AND grantor_role.rolname = 'supabase_admin'
         AND m.admin_option IS TRUE
         AND m.set_option IS FALSE
         AND m.inherit_option IS FALSE
     )
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_auth_members m
       JOIN pg_catalog.pg_roles r ON r.oid = m.member
       WHERE r.rolname = 'fuelshift_rpc_owner'
     )
     OR pg_catalog.has_schema_privilege('fuelshift_rpc_owner', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'M009 owner isolation assertion failed';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_roles owner_role ON owner_role.oid = p.proowner
    WHERE p.oid = pg_catalog.to_regprocedure('public.get_manager_daily_summary(text)')
      AND owner_role.rolname = 'fuelshift_rpc_owner'
      AND p.prosecdef IS TRUE
      AND 'search_path=""' = ANY (COALESCE(p.proconfig, ARRAY[]::text[]))
  ) THEN
    RAISE EXCEPTION 'M009 SECURITY DEFINER / search_path / owner assertion failed';
  END IF;

  IF pg_catalog.has_function_privilege('public', 'public.get_manager_daily_summary(text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_manager_daily_summary(text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', 'public.get_manager_daily_summary(text)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('authenticated', 'public.get_manager_daily_summary(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'M009 RPC grant verification failed';
  END IF;
END $$;
