-- M004 (M3 milestone component): Shift opening, baseline continuity, and availability/current-shift reads.
-- Target: FuelShift / myejcmouwulpsmwvbbcz. Review and approve separately before remote execution.
-- Executes as a single implicit transaction under postgres via Supabase CLI extended-query batch.
-- Preserves all M001-M003 invariants: dedicated NOLOGIN/NOINHERIT/NOBYPASSRLS function owner,
-- empty fixed search_path, Option A owner membership, JWT claim expression without Auth schema dependency,
-- and NO premature authenticated EXECUTE grants until the full M004 RPC surface is completed and verified.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M004 opening component requires postgres as migration creator';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fuelshift_rpc_owner')
     OR pg_catalog.to_regclass('public.profiles') IS NULL
     OR pg_catalog.to_regclass('public.system_settings') IS NULL
     OR pg_catalog.to_regclass('public.nozzles') IS NULL
     OR pg_catalog.to_regclass('public.shift_audit_logs') IS NULL
     OR pg_catalog.to_regclass('private.mutation_requests') IS NULL
     OR pg_catalog.to_regclass('public.shifts') IS NULL
     OR pg_catalog.to_regclass('public.shift_readings') IS NULL
     OR pg_catalog.to_regclass('public.shift_collections') IS NULL
     OR pg_catalog.to_regprocedure('private.active_role()') IS NULL
     OR pg_catalog.to_regprocedure('private.can_read_shift(uuid)') IS NULL THEN
    RAISE EXCEPTION 'M001-M003 foundation objects missing; cannot apply M004 opening component';
  END IF;
  IF pg_catalog.to_regprocedure('private.resolve_nozzle_opening(uuid)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.open_shift(uuid)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.get_station_availability()') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.get_current_shift()') IS NOT NULL THEN
    RAISE EXCEPTION 'M004 opening/read functions already exist; manual review required';
  END IF;
END $$;

-- Temporary installation privileges for function ownership transfer; all removed below.
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public, private TO fuelshift_rpc_owner;

-- Private DTO serialization and baseline continuity helpers (no app EXECUTE).
CREATE FUNCTION private.iso_utc(p_ts timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_ts IS NULL THEN NULL
    ELSE pg_catalog.to_char(p_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  END;
$$;
REVOKE ALL ON FUNCTION private.iso_utc(timestamptz) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.shift_summary_dto(p_row public.shifts) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'id', p_row.id,
    'shift_number', p_row.shift_number::text,
    'attendant_id', p_row.attendant_id,
    'status', p_row.status,
    'version', p_row.version,
    'opened_at', private.iso_utc(p_row.opened_at),
    'submitted_at', private.iso_utc(p_row.submitted_at),
    'reviewed_at', private.iso_utc(p_row.reviewed_at),
    'reviewed_by', p_row.reviewed_by,
    'review_remark', p_row.review_remark,
    'threshold', p_row.threshold_snapshot::text,
    'total_sales', p_row.total_sales::text,
    'total_collections', p_row.total_collections::text,
    'discrepancy', p_row.discrepancy::text,
    'flagged', p_row.is_discrepancy_flagged,
    'updated_at', private.iso_utc(p_row.updated_at)
  );
$$;
REVOKE ALL ON FUNCTION private.shift_summary_dto(public.shifts) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.reading_dto(p_row public.shift_readings) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'nozzle_id', p_row.nozzle_id,
    'code', p_row.nozzle_code_snapshot,
    'product', p_row.product_snapshot,
    'opening', p_row.opening_reading::text,
    'closing', p_row.closing_reading::text,
    'price', p_row.price_snapshot::text,
    'litres', p_row.litres_sold::text,
    'sales', p_row.sales_amount::text
  );
$$;
REVOKE ALL ON FUNCTION private.reading_dto(public.shift_readings) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.collection_dto(p_row public.shift_collections) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'cash', p_row.cash::text,
    'upi', p_row.upi::text,
    'card', p_row.card::text,
    'total', p_row.total_collection::text
  );
$$;
REVOKE ALL ON FUNCTION private.collection_dto(public.shift_collections) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.shift_detail_dto(p_shift_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_shift public.shifts%ROWTYPE;
  v_readings jsonb;
  v_collections jsonb;
  v_col_row public.shift_collections%ROWTYPE;
BEGIN
  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT pg_catalog.coalesce(
    pg_catalog.jsonb_agg(private.reading_dto(sr) ORDER BY sr.nozzle_id ASC),
    '[]'::pg_catalog.jsonb
  )
  INTO v_readings
  FROM public.shift_readings AS sr
  WHERE sr.shift_id = p_shift_id;

  SELECT * INTO v_col_row FROM public.shift_collections WHERE shift_id = p_shift_id;
  IF FOUND THEN
    v_collections := private.collection_dto(v_col_row);
  ELSE
    v_collections := NULL;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'shift', private.shift_summary_dto(v_shift),
    'readings', v_readings,
    'collections', v_collections
  );
END
$$;
REVOKE ALL ON FUNCTION private.shift_detail_dto(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Resolve authoritative opening baseline for a nozzle:
-- Only the latest APPROVED shift closing reading advances the baseline;
-- OPEN, SUBMITTED, and RETURNED shifts never advance the baseline.
-- If APPROVED history exists for the nozzle with a NULL closing_reading, fail with INTEGRITY_ERROR.
CREATE FUNCTION private.resolve_nozzle_opening(p_nozzle_id uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_closing numeric(14,3);
  v_initial numeric(14,3);
BEGIN
  SELECT sr.closing_reading
    INTO v_closing
  FROM public.shift_readings AS sr
  JOIN public.shifts AS s ON s.id = sr.shift_id
  WHERE sr.nozzle_id = p_nozzle_id
    AND s.status = 'APPROVED'::public.status
  ORDER BY s.shift_number DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_closing IS NULL THEN
      RAISE EXCEPTION 'OPEN|INTEGRITY_ERROR|Approved shift history is missing closing reading';
    END IF;
    RETURN v_closing;
  END IF;

  SELECT n.initial_reading
    INTO v_initial
  FROM public.nozzles AS n
  WHERE n.id = p_nozzle_id;

  IF NOT FOUND OR v_initial IS NULL THEN
    RAISE EXCEPTION 'OPEN|INTEGRITY_ERROR|Nozzle initial baseline is missing';
  END IF;

  RETURN v_initial;
END
$$;
REVOKE ALL ON FUNCTION private.resolve_nozzle_opening(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Public RPCs (defined here; authenticated EXECUTE withheld until full M004 completion).
CREATE FUNCTION public.open_shift(p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_settings public.system_settings%ROWTYPE;
  v_canonical jsonb := '{}'::pg_catalog.jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_active_nozzle public.nozzles%ROWTYPE;
  v_active_count integer := 0;
  v_last_ts timestamptz;
  v_now timestamptz;
  v_shift_id uuid;
  v_opening numeric(14,3);
  v_after jsonb;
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

  BEGIN
    -- Station-first lock order: serialize all open/config/lifecycle mutations.
    SELECT * INTO v_settings FROM public.system_settings WHERE id = 1 FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'OPEN|CONFIG_MISSING|Station settings missing';
    END IF;

    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'ATTENDANT'::public.role THEN
      RAISE EXCEPTION 'OPEN|FORBIDDEN|Access denied';
    END IF;

    IF p_request_id IS NULL OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid THEN
      RAISE EXCEPTION 'OPEN|INVALID_INPUT|Valid request_id is required';
    END IF;

    SELECT * INTO v_existing
    FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'open_shift' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'OPEN|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.shifts
      WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status)
    ) THEN
      RAISE EXCEPTION 'OPEN|SHIFT_EXISTS|An unresolved shift already exists';
    END IF;

    -- Lock active nozzles in deterministic ID order and verify 1..100 cardinality.
    SELECT pg_catalog.count(*)::integer INTO v_active_count
    FROM (
      SELECT id FROM public.nozzles
      WHERE is_active = true
      ORDER BY id ASC
      FOR UPDATE
    ) AS locked_nozzles;

    IF v_active_count = 0 THEN
      RAISE EXCEPTION 'OPEN|NO_ACTIVE_NOZZLES|At least one active nozzle is required to open a shift';
    END IF;
    IF v_active_count > 100 THEN
      RAISE EXCEPTION 'OPEN|INTEGRITY_ERROR|Active nozzle count exceeds 100';
    END IF;

    SELECT pg_catalog.coalesce(pg_catalog.max(updated_at), '-infinity'::timestamptz)
      INTO v_last_ts
    FROM public.shifts;
    v_now := GREATEST(pg_catalog.clock_timestamp(), v_last_ts);

    INSERT INTO public.shifts (
      settings_id, attendant_id, status, opened_at, threshold_snapshot, version, created_at, updated_at
    ) VALUES (
      1, v_actor_id, 'OPEN'::public.status, v_now, v_settings.discrepancy_threshold, 1, v_now, v_now
    ) RETURNING id INTO v_shift_id;

    FOR v_active_nozzle IN
      SELECT * FROM public.nozzles
      WHERE is_active = true
      ORDER BY id ASC
    LOOP
      v_opening := private.resolve_nozzle_opening(v_active_nozzle.id);
      INSERT INTO public.shift_readings (
        shift_id, nozzle_id, nozzle_code_snapshot, product_snapshot,
        opening_reading, closing_reading, price_snapshot, updated_at
      ) VALUES (
        v_shift_id, v_active_nozzle.id, v_active_nozzle.code, v_active_nozzle.product,
        v_opening, NULL, v_active_nozzle.price_per_litre, v_now
      );
    END LOOP;

    v_after := private.shift_detail_dto(v_shift_id);

    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      v_shift_id, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'SHIFT_OPENED'::public.audit_action, 'SHIFT'::public.audit_entity_type,
      v_shift_id::text, NULL, v_after, NULL, v_now
    );

    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'open_shift', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN unique_violation THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'CONFLICT', 'message', 'Concurrent shift state conflict; please reload');
    WHEN serialization_failure OR deadlock_detected THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'RETRYABLE', 'message', 'Concurrent update conflict; please retry');
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'OPEN|%' THEN
        RETURN pg_catalog.jsonb_build_object(
          'ok', false,
          'code', pg_catalog.split_part(SQLERRM, '|', 2),
          'message', pg_catalog.split_part(SQLERRM, '|', 3)
        );
      END IF;
      RAISE;
  END;
END
$$;
REVOKE ALL ON FUNCTION public.open_shift(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Availability read RPC: returns only generic {available: boolean} to active ATTENDANT/MANAGER.
CREATE FUNCTION public.get_station_availability() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_has_settings boolean;
  v_has_unresolved boolean;
  v_active_count integer;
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
  IF v_actor_role IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Access denied');
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.system_settings WHERE id = 1) INTO v_has_settings;
  IF NOT v_has_settings THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'CONFIG_MISSING', 'message', 'Station settings missing');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.shifts
    WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status)
  ) INTO v_has_unresolved;

  SELECT pg_catalog.count(*)::integer INTO v_active_count
  FROM public.nozzles
  WHERE is_active = true;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'data', pg_catalog.jsonb_build_object(
      'available', (NOT v_has_unresolved AND v_active_count >= 1 AND v_active_count <= 100)
    )
  );
END
$$;
REVOKE ALL ON FUNCTION public.get_station_availability() FROM PUBLIC, anon, authenticated, service_role;

-- Current shift read RPC: MANAGER sees station unresolved shift; ATTENDANT sees own unresolved shift only.
CREATE FUNCTION public.get_current_shift() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_shift public.shifts%ROWTYPE;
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
  IF v_actor_role IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Access denied');
  END IF;

  SELECT * INTO v_shift
  FROM public.shifts
  WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', pg_catalog.jsonb_build_object('shift', NULL));
  END IF;

  IF v_actor_role = 'MANAGER'::public.role OR v_shift.attendant_id = v_actor_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'data', pg_catalog.jsonb_build_object('shift', private.shift_detail_dto(v_shift.id))
    );
  END IF;

  -- Never reveal another attendant's unresolved shift details.
  RETURN pg_catalog.jsonb_build_object('ok', true, 'data', pg_catalog.jsonb_build_object('shift', NULL));
END
$$;
REVOKE ALL ON FUNCTION public.get_current_shift() FROM PUBLIC, anon, authenticated, service_role;

-- Transfer function ownership to fuelshift_rpc_owner after revocations complete.
ALTER FUNCTION private.iso_utc(timestamptz) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.shift_summary_dto(public.shifts) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.reading_dto(public.shift_readings) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.collection_dto(public.shift_collections) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.shift_detail_dto(uuid) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.resolve_nozzle_opening(uuid) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.open_shift(uuid) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.get_station_availability() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.get_current_shift() OWNER TO fuelshift_rpc_owner;

REVOKE CREATE ON SCHEMA public, private FROM fuelshift_rpc_owner;
REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;

-- Preserve Option A membership, owner isolation, and premature-exposure assertions.
DO $$
BEGIN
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
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m
                JOIN pg_catalog.pg_roles r ON r.oid = m.member
                WHERE r.rolname = 'fuelshift_rpc_owner')
     OR pg_catalog.has_schema_privilege('fuelshift_rpc_owner', 'public', 'CREATE')
     OR pg_catalog.has_schema_privilege('fuelshift_rpc_owner', 'private', 'CREATE') THEN
    RAISE EXCEPTION 'M004 opening owner isolation assertion failed';
  END IF;

  IF pg_catalog.has_function_privilege('public', 'public.open_shift(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.open_shift(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.open_shift(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.get_station_availability()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_station_availability()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.get_station_availability()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.get_current_shift()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_current_shift()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.get_current_shift()', 'EXECUTE') THEN
    RAISE EXCEPTION 'M004 premature RPC execution grant assertion failed';
  END IF;
END $$;
