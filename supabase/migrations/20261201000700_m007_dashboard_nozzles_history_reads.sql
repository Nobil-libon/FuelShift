-- M007 (M6 integration support): Remaining read RPCs (get_dashboard, get_active_nozzles, get_shift_history).
-- Target: FuelShift / myejcmouwulpsmwvbbcz. Review and approve separately before remote execution.
-- Completes the canonical 20-RPC public interface without modifying M001-M006.
-- Preserves all M001-M006 invariants: dedicated NOLOGIN/NOINHERIT/NOBYPASSRLS function owner,
-- empty fixed search_path, Option A owner membership, JWT claim expression without Auth schema dependency,
-- and NO premature authenticated EXECUTE grants until the final security-completion milestone.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M007 read surface requires postgres as migration creator';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fuelshift_rpc_owner')
     OR pg_catalog.to_regclass('public.profiles') IS NULL
     OR pg_catalog.to_regclass('public.system_settings') IS NULL
     OR pg_catalog.to_regclass('public.nozzles') IS NULL
     OR pg_catalog.to_regclass('public.shifts') IS NULL
     OR pg_catalog.to_regprocedure('private.active_role()') IS NULL
     OR pg_catalog.to_regprocedure('private.nozzle_dto(public.nozzles)') IS NULL
     OR pg_catalog.to_regprocedure('private.settings_dto(public.system_settings)') IS NULL
     OR pg_catalog.to_regprocedure('private.shift_summary_dto(public.shifts)') IS NULL
     OR pg_catalog.to_regprocedure('private.parse_positive_bigid(text)') IS NULL THEN
    RAISE EXCEPTION 'M001-M006 foundation objects missing; cannot apply M007 read surface';
  END IF;
  IF pg_catalog.to_regprocedure('public.get_dashboard()') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.get_active_nozzles(text, integer)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.get_shift_history(public.status, text, integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'M007 read RPCs already exist; manual review required';
  END IF;
END $$;

-- Temporary installation privileges for function ownership transfer; all removed below.
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public TO fuelshift_rpc_owner;

-- Role-aware station dashboard read RPC (F-04): single STABLE snapshot, zero mutations.
CREATE FUNCTION public.get_dashboard() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_settings public.system_settings%ROWTYPE;
  v_unresolved public.shifts%ROWTYPE;
  v_has_unresolved boolean := false;
  v_current_dto jsonb := NULL;
  v_recent jsonb := '[]'::pg_catalog.jsonb;
  v_active_count integer := 0;
  v_pending_count integer := 0;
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

  SELECT * INTO v_settings FROM public.system_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'CONFIG_MISSING', 'message', 'Station settings missing');
  END IF;

  SELECT * INTO v_unresolved
  FROM public.shifts
  WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status)
  LIMIT 1;
  v_has_unresolved := FOUND;

  SELECT pg_catalog.count(*)::integer
    INTO v_active_count
  FROM public.nozzles
  WHERE is_active = true;

  IF v_actor_role = 'ATTENDANT'::public.role THEN
    IF v_has_unresolved AND v_unresolved.attendant_id = v_actor_id THEN
      v_current_dto := private.shift_summary_dto(v_unresolved);
    END IF;

    SELECT pg_catalog.coalesce(
      pg_catalog.jsonb_agg(private.shift_summary_dto(r) ORDER BY r.shift_number DESC),
      '[]'::pg_catalog.jsonb
    )
    INTO v_recent
    FROM (
      SELECT *
      FROM public.shifts
      WHERE attendant_id = v_actor_id
      ORDER BY shift_number DESC
      LIMIT 5
    ) AS r;

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'data', pg_catalog.jsonb_build_object(
        'role', 'ATTENDANT',
        'current_shift', v_current_dto,
        'recent', v_recent,
        'available', (NOT v_has_unresolved AND v_active_count >= 1 AND v_active_count <= 100)
      )
    );
  END IF;

  IF v_has_unresolved THEN
    v_current_dto := private.shift_summary_dto(v_unresolved);
  END IF;

  SELECT pg_catalog.count(*)::integer
    INTO v_pending_count
  FROM public.shifts
  WHERE status = 'SUBMITTED'::public.status;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'data', pg_catalog.jsonb_build_object(
      'role', 'MANAGER',
      'current_shift', v_current_dto,
      'pending_count', v_pending_count,
      'active_nozzle_count', v_active_count,
      'settings', private.settings_dto(v_settings)
    )
  );
END
$$;
REVOKE ALL ON FUNCTION public.get_dashboard() FROM PUBLIC, anon, authenticated, service_role;

-- Role-aware nozzle master read RPC (F-04): ascending unique normalized code cursor, limit + 1.
CREATE FUNCTION public.get_active_nozzles(
  p_after_code text DEFAULT NULL,
  p_limit integer DEFAULT 20
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_items jsonb := '[]'::pg_catalog.jsonb;
  v_next_cursor text := NULL;
  v_count integer := 0;
  v_row public.nozzles%ROWTYPE;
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

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Page limit must be between 1 and 50');
  END IF;

  IF p_after_code IS NOT NULL THEN
    IF p_after_code ~ '[\r\n]'
       OR p_after_code <> pg_catalog.upper(pg_catalog.btrim(p_after_code))
       OR p_after_code !~ '^[A-Z0-9_-]{1,24}$' THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Invalid nozzle cursor');
    END IF;
  END IF;

  FOR v_row IN
    SELECT *
    FROM public.nozzles AS n
    WHERE (v_actor_role = 'MANAGER'::public.role OR n.is_active = true)
      AND (p_after_code IS NULL OR n.code > p_after_code)
    ORDER BY n.code ASC
    LIMIT (p_limit + 1)
  LOOP
    v_count := v_count + 1;
    IF v_count <= p_limit THEN
      IF v_actor_role = 'MANAGER'::public.role THEN
        v_items := v_items || pg_catalog.jsonb_build_array(private.nozzle_dto(v_row));
      ELSE
        v_items := v_items || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'id', v_row.id,
            'code', v_row.code,
            'product', v_row.product,
            'price_per_litre', pg_catalog.to_char(v_row.price_per_litre, 'FM9990.00')
          )
        );
      END IF;
      v_next_cursor := v_row.code;
    ELSE
      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'data', pg_catalog.jsonb_build_object(
          'items', v_items,
          'next_cursor', v_next_cursor
        )
      );
    END IF;
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'data', pg_catalog.jsonb_build_object(
      'items', v_items,
      'next_cursor', NULL
    )
  );
END
$$;
REVOKE ALL ON FUNCTION public.get_active_nozzles(text, integer) FROM PUBLIC, anon, authenticated, service_role;

-- Role-aware shift history read RPC (F-04): ATTENDANT own shifts only; MANAGER all shifts; optional status filter.
CREATE FUNCTION public.get_shift_history(
  p_status public.status DEFAULT NULL,
  p_before_shift_number text DEFAULT NULL,
  p_limit integer DEFAULT 20
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_cursor bigint := NULL;
  v_items jsonb := '[]'::pg_catalog.jsonb;
  v_next_cursor text := NULL;
  v_count integer := 0;
  v_row public.shifts%ROWTYPE;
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

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Page limit must be between 1 and 50');
  END IF;

  IF p_before_shift_number IS NOT NULL THEN
    v_cursor := private.parse_positive_bigid(p_before_shift_number);
    IF v_cursor IS NULL THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Invalid pagination cursor');
    END IF;
  END IF;

  FOR v_row IN
    SELECT *
    FROM public.shifts AS s
    WHERE (v_actor_role = 'MANAGER'::public.role OR s.attendant_id = v_actor_id)
      AND (p_status IS NULL OR s.status = p_status)
      AND (v_cursor IS NULL OR s.shift_number < v_cursor)
    ORDER BY s.shift_number DESC
    LIMIT (p_limit + 1)
  LOOP
    v_count := v_count + 1;
    IF v_count <= p_limit THEN
      v_items := v_items || pg_catalog.jsonb_build_array(private.shift_summary_dto(v_row));
      v_next_cursor := v_row.shift_number::text;
    ELSE
      RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'data', pg_catalog.jsonb_build_object(
          'items', v_items,
          'next_cursor', v_next_cursor
        )
      );
    END IF;
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'data', pg_catalog.jsonb_build_object(
      'items', v_items,
      'next_cursor', NULL
    )
  );
END
$$;
REVOKE ALL ON FUNCTION public.get_shift_history(public.status, text, integer) FROM PUBLIC, anon, authenticated, service_role;

-- Transfer ownership to fuelshift_rpc_owner after revocations complete.
ALTER FUNCTION public.get_dashboard() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.get_active_nozzles(text, integer) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.get_shift_history(public.status, text, integer) OWNER TO fuelshift_rpc_owner;

REVOKE CREATE ON SCHEMA public FROM fuelshift_rpc_owner;
REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;

-- Preserve Option A membership, owner isolation, and no premature EXECUTE grants.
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
    RAISE EXCEPTION 'M007 read surface owner isolation assertion failed';
  END IF;

  IF pg_catalog.has_function_privilege('PUBLIC', 'public.get_dashboard()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_dashboard()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.get_dashboard()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('PUBLIC', 'public.get_active_nozzles(text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_active_nozzles(text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.get_active_nozzles(text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('PUBLIC', 'public.get_shift_history(public.status, text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_shift_history(public.status, text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.get_shift_history(public.status, text, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'M007 premature RPC execution grant assertion failed';
  END IF;
END $$;
