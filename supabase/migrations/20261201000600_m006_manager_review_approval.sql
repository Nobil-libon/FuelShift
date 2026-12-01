-- M006 (M5 milestone component): Manager review queue, shift detail, audit read, return, and approval.
-- Target: FuelShift / myejcmouwulpsmwvbbcz. Review and approve separately before remote execution.
-- Executes as a single implicit transaction under postgres via Supabase CLI extended-query batch.
-- Preserves all M001-M005 invariants: dedicated NOLOGIN/NOINHERIT/NOBYPASSRLS function owner,
-- empty fixed search_path, Option A owner membership, JWT claim expression without Auth schema dependency,
-- reuse of M002/M003/M004/M005 triggers, helpers, and DTO builders, and NO premature authenticated EXECUTE grants.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M006 manager review component requires postgres as migration creator';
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
     OR pg_catalog.to_regprocedure('private.iso_utc(timestamptz)') IS NULL
     OR pg_catalog.to_regprocedure('private.shift_summary_dto(public.shifts)') IS NULL
     OR pg_catalog.to_regprocedure('private.shift_detail_dto(uuid)') IS NULL
     OR pg_catalog.to_regprocedure('private.compute_reconciliation_summary(numeric, numeric, numeric)') IS NULL THEN
    RAISE EXCEPTION 'M001-M005 foundation objects missing; cannot apply M006 manager review component';
  END IF;
  IF pg_catalog.to_regprocedure('private.audit_dto(public.shift_audit_logs)') IS NOT NULL
     OR pg_catalog.to_regprocedure('private.parse_positive_bigid(text)') IS NOT NULL
     OR pg_catalog.to_regprocedure('private.parse_review_remark(text)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.get_manager_pending_reviews(text, integer)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.get_shift_detail(uuid)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.get_shift_audit(uuid, text, integer)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.return_shift(uuid, uuid, integer, text)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.approve_shift(uuid, uuid, integer, text)') IS NOT NULL THEN
    RAISE EXCEPTION 'M006 manager review functions already exist; manual review required';
  END IF;
END $$;

-- Temporary installation privileges for function ownership transfer; all removed below.
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public, private TO fuelshift_rpc_owner;

-- Canonical positive bigint keyset cursor parser (rejects non-canonical text or bigint overflow).
CREATE FUNCTION private.parse_positive_bigid(p_raw text) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_num numeric;
BEGIN
  IF p_raw IS NULL
     OR p_raw ~ '[\r\n]'
     OR p_raw !~ '^[1-9][0-9]*$' THEN
    RETURN NULL;
  END IF;
  IF pg_catalog.char_length(p_raw) > 19 THEN
    RETURN NULL;
  END IF;
  v_num := p_raw::pg_catalog.numeric;
  IF v_num < 1 OR v_num > 9223372036854775807::pg_catalog.numeric THEN
    RETURN NULL;
  END IF;
  RETURN p_raw::pg_catalog.bigint;
END
$$;
REVOKE ALL ON FUNCTION private.parse_positive_bigid(text) FROM PUBLIC, anon, authenticated, service_role;

-- Shared review remark normalizer (trims surrounding whitespace, enforces non-blank 1..500 chars).
CREATE FUNCTION private.parse_review_remark(p_raw text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_remark text;
BEGIN
  IF p_raw IS NULL THEN
    RETURN NULL;
  END IF;
  v_remark := pg_catalog.btrim(p_raw, E' \t\r\n\f\v');
  IF v_remark !~ '[^[:space:]]'
     OR pg_catalog.char_length(v_remark) < 1
     OR pg_catalog.char_length(v_remark) > 500 THEN
    RETURN NULL;
  END IF;
  RETURN v_remark;
END
$$;
REVOKE ALL ON FUNCTION private.parse_review_remark(text) FROM PUBLIC, anon, authenticated, service_role;

-- Audit row serializer matching canonical Audit DTO shape (section 11.2).
CREATE FUNCTION private.audit_dto(p_row public.shift_audit_logs) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'id', p_row.id::text,
    'shift_id', p_row.shift_id,
    'actor_id', p_row.actor_id,
    'actor_kind', p_row.actor_kind,
    'operator_ref', p_row.operator_ref,
    'request_id', p_row.request_id,
    'action', p_row.action,
    'entity_type', p_row.entity_type,
    'entity_id', p_row.entity_id,
    'before_data', p_row.before_data,
    'after_data', p_row.after_data,
    'remark', p_row.remark,
    'created_at', private.iso_utc(p_row.created_at)
  );
$$;
REVOKE ALL ON FUNCTION private.audit_dto(public.shift_audit_logs) FROM PUBLIC, anon, authenticated, service_role;

-- Read-only manager pending review queue (F-04): SUBMITTED shifts only, descending shift_number keyset.
CREATE FUNCTION public.get_manager_pending_reviews(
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
  IF v_actor_role IS NULL OR v_actor_role <> 'MANAGER'::public.role THEN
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
    WHERE s.status = 'SUBMITTED'::public.status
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
REVOKE ALL ON FUNCTION public.get_manager_pending_reviews(text, integer) FROM PUBLIC, anon, authenticated, service_role;

-- Read-only shift detail (F-04): MANAGER reads any shift; ATTENDANT reads own shift only.
CREATE FUNCTION public.get_shift_detail(p_id uuid) RETURNS jsonb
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

  IF p_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Valid shift id is required');
  END IF;

  SELECT * INTO v_shift FROM public.shifts WHERE id = p_id;
  IF NOT FOUND OR (v_actor_role <> 'MANAGER'::public.role AND v_shift.attendant_id <> v_actor_id) THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Shift not found');
  END IF;

  RETURN pg_catalog.jsonb_build_object('ok', true, 'data', private.shift_detail_dto(p_id));
END
$$;
REVOKE ALL ON FUNCTION public.get_shift_detail(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Read-only audit trail (F-04): MANAGER reads all or filtered shift audit; ATTENDANT reads own shift APP events only.
CREATE FUNCTION public.get_shift_audit(
  p_shift_id uuid DEFAULT NULL,
  p_before_audit_id text DEFAULT NULL,
  p_limit integer DEFAULT 20
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_cursor bigint := NULL;
  v_shift public.shifts%ROWTYPE;
  v_items jsonb := '[]'::pg_catalog.jsonb;
  v_next_cursor text := NULL;
  v_count integer := 0;
  v_row public.shift_audit_logs%ROWTYPE;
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

  IF p_before_audit_id IS NOT NULL THEN
    v_cursor := private.parse_positive_bigid(p_before_audit_id);
    IF v_cursor IS NULL THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Invalid pagination cursor');
    END IF;
  END IF;

  IF v_actor_role = 'ATTENDANT'::public.role THEN
    IF p_shift_id IS NULL THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Shift id is required');
    END IF;
    SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
    IF NOT FOUND OR v_shift.attendant_id <> v_actor_id THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Shift not found');
    END IF;
  ELSIF p_shift_id IS NOT NULL THEN
    SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
    IF NOT FOUND THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Shift not found');
    END IF;
  END IF;

  FOR v_row IN
    SELECT *
    FROM public.shift_audit_logs AS sal
    WHERE (p_shift_id IS NULL OR sal.shift_id = p_shift_id)
      AND (
        v_actor_role = 'MANAGER'::public.role
        OR (sal.actor_kind = 'APP'::public.audit_actor_kind AND sal.shift_id = p_shift_id)
      )
      AND (v_cursor IS NULL OR sal.id < v_cursor)
    ORDER BY sal.id DESC
    LIMIT (p_limit + 1)
  LOOP
    v_count := v_count + 1;
    IF v_count <= p_limit THEN
      v_items := v_items || pg_catalog.jsonb_build_array(private.audit_dto(v_row));
      v_next_cursor := v_row.id::text;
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
REVOKE ALL ON FUNCTION public.get_shift_audit(uuid, text, integer) FROM PUBLIC, anon, authenticated, service_role;

-- Manager return mutation: SUBMITTED -> RETURNED; preserves financial rows, snapshots, and attendant ownership.
CREATE FUNCTION public.return_shift(
  p_request_id uuid,
  p_id uuid,
  p_expected_version integer,
  p_remark text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_settings public.system_settings%ROWTYPE;
  v_remark text;
  v_canonical jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
  v_reading_count integer;
  v_incomplete_count integer;
  v_col_row public.shift_collections%ROWTYPE;
  v_before_summary jsonb;
  v_now timestamptz;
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
    -- 1. Lock station singleton first.
    SELECT * INTO v_settings FROM public.system_settings WHERE id = 1 FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'REVIEW|CONFIG_MISSING|Station settings missing';
    END IF;

    -- 2. Verify active MANAGER after lock, before replay lookup.
    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'MANAGER'::public.role THEN
      RAISE EXCEPTION 'REVIEW|FORBIDDEN|Access denied';
    END IF;

    -- 3. Validate and canonicalize input parameters before idempotency lookup.
    IF p_request_id IS NULL
       OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid
       OR p_id IS NULL
       OR p_expected_version IS NULL
       OR p_expected_version <= 0 THEN
      RAISE EXCEPTION 'REVIEW|INVALID_INPUT|Valid request_id, shift id, and positive expected_version are required';
    END IF;

    v_remark := private.parse_review_remark(p_remark);
    IF v_remark IS NULL THEN
      RAISE EXCEPTION 'REVIEW|INVALID_INPUT|Review remark must be 1 to 500 non-whitespace characters';
    END IF;

    v_canonical := pg_catalog.jsonb_build_object(
      'id', p_id::text,
      'expected_version', p_expected_version,
      'remark', v_remark
    );

    -- 4. Replay or conflict check in private idempotency ledger.
    SELECT * INTO v_existing
    FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'return_shift' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'REVIEW|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    -- 5. Lock target shift and validate SUBMITTED state and expected version.
    SELECT * INTO v_shift FROM public.shifts WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'REVIEW|NOT_FOUND|Shift not found';
    END IF;

    IF v_shift.status <> 'SUBMITTED'::public.status THEN
      RAISE EXCEPTION 'REVIEW|INVALID_STATE|Only submitted shifts can be returned';
    END IF;

    IF v_shift.version <> p_expected_version THEN
      RAISE EXCEPTION 'REVIEW|STALE_VERSION|Shift version is out of date';
    END IF;

    IF v_shift.version >= 2147483647 THEN
      RAISE EXCEPTION 'REVIEW|VERSION_EXHAUSTED|Shift version limit reached';
    END IF;

    -- 6. Lock dependent child rows in deterministic order.
    SELECT pg_catalog.count(*)::integer,
           pg_catalog.count(*) FILTER (WHERE sr.closing_reading IS NULL)::integer
      INTO v_reading_count, v_incomplete_count
    FROM (
      SELECT * FROM public.shift_readings
      WHERE shift_id = p_id
      ORDER BY nozzle_id ASC
      FOR UPDATE
    ) AS sr;

    IF v_reading_count < 1 OR v_incomplete_count > 0 THEN
      RAISE EXCEPTION 'REVIEW|INTEGRITY_ERROR|Submitted shift readings are incomplete';
    END IF;

    SELECT * INTO v_col_row
    FROM public.shift_collections
    WHERE shift_id = p_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'REVIEW|INTEGRITY_ERROR|Submitted shift collections are missing';
    END IF;

    v_before_summary := private.shift_summary_dto(v_shift);
    v_now := GREATEST(
      pg_catalog.clock_timestamp(),
      v_shift.updated_at,
      pg_catalog.coalesce(v_shift.submitted_at, '-infinity'::timestamptz),
      v_col_row.updated_at
    );

    -- 7. Transition SUBMITTED -> RETURNED while preserving attendant_id and financial rows.
    UPDATE public.shifts
    SET status = 'RETURNED'::public.status,
        reviewed_at = v_now,
        reviewed_by = v_actor_id,
        review_remark = v_remark,
        version = v_shift.version + 1,
        updated_at = v_now
    WHERE id = p_id;

    v_after := private.shift_detail_dto(p_id);

    -- 8. Record SHIFT_RETURNED audit event and ledger entry under p_request_id.
    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      p_id, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'SHIFT_RETURNED'::public.audit_action, 'SHIFT'::public.audit_entity_type,
      p_id::text, v_before_summary, v_after -> 'shift', v_remark, v_now
    );

    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'return_shift', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN serialization_failure OR deadlock_detected THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'RETRYABLE', 'message', 'Concurrent update conflict; please retry');
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'REVIEW|%' THEN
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
REVOKE ALL ON FUNCTION public.return_shift(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated, service_role;

-- Manager approval mutation: SUBMITTED -> APPROVED; recomputes & verifies persisted financial summary inside tx.
CREATE FUNCTION public.approve_shift(
  p_request_id uuid,
  p_id uuid,
  p_expected_version integer,
  p_remark text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_settings public.system_settings%ROWTYPE;
  v_remark text;
  v_canonical jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
  v_reading_count integer;
  v_incomplete_count integer;
  v_formula_mismatch_count integer;
  v_total_sales numeric(20,2);
  v_col_row public.shift_collections%ROWTYPE;
  v_summary jsonb;
  v_before_summary jsonb;
  v_now timestamptz;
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
    -- 1. Lock station singleton first.
    SELECT * INTO v_settings FROM public.system_settings WHERE id = 1 FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'REVIEW|CONFIG_MISSING|Station settings missing';
    END IF;

    -- 2. Verify active MANAGER after lock, before replay lookup.
    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'MANAGER'::public.role THEN
      RAISE EXCEPTION 'REVIEW|FORBIDDEN|Access denied';
    END IF;

    -- 3. Validate and canonicalize inputs before idempotency lookup.
    IF p_request_id IS NULL
       OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid
       OR p_id IS NULL
       OR p_expected_version IS NULL
       OR p_expected_version <= 0 THEN
      RAISE EXCEPTION 'REVIEW|INVALID_INPUT|Valid request_id, shift id, and positive expected_version are required';
    END IF;

    v_remark := private.parse_review_remark(p_remark);
    IF v_remark IS NULL THEN
      RAISE EXCEPTION 'REVIEW|INVALID_INPUT|Approval remark must be 1 to 500 non-whitespace characters';
    END IF;

    v_canonical := pg_catalog.jsonb_build_object(
      'id', p_id::text,
      'expected_version', p_expected_version,
      'remark', v_remark
    );

    -- 4. Replay or conflict check in private idempotency ledger.
    SELECT * INTO v_existing
    FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'approve_shift' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'REVIEW|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    -- 5. Lock target shift and validate SUBMITTED state and expected version.
    SELECT * INTO v_shift FROM public.shifts WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'REVIEW|NOT_FOUND|Shift not found';
    END IF;

    IF v_shift.status <> 'SUBMITTED'::public.status THEN
      RAISE EXCEPTION 'REVIEW|INVALID_STATE|Only submitted shifts can be approved';
    END IF;

    IF v_shift.version <> p_expected_version THEN
      RAISE EXCEPTION 'REVIEW|STALE_VERSION|Shift version is out of date';
    END IF;

    IF v_shift.version >= 2147483647 THEN
      RAISE EXCEPTION 'REVIEW|VERSION_EXHAUSTED|Shift version limit reached';
    END IF;

    -- 6. Lock dependent child rows in deterministic order and verify completeness + exact recalculation.
    SELECT pg_catalog.count(*)::integer,
           pg_catalog.count(*) FILTER (WHERE sr.closing_reading IS NULL)::integer,
           pg_catalog.count(*) FILTER (
             WHERE sr.closing_reading IS NULL
                OR sr.closing_reading < sr.opening_reading
                OR sr.litres_sold IS DISTINCT FROM (sr.closing_reading - sr.opening_reading)
                OR sr.sales_amount IS DISTINCT FROM pg_catalog.round((sr.closing_reading - sr.opening_reading) * sr.price_snapshot, 2)
           )::integer,
           pg_catalog.coalesce(
             pg_catalog.sum(pg_catalog.round((sr.closing_reading - sr.opening_reading) * sr.price_snapshot, 2)),
             0.00
           )::numeric(20,2)
      INTO v_reading_count, v_incomplete_count, v_formula_mismatch_count, v_total_sales
    FROM (
      SELECT * FROM public.shift_readings
      WHERE shift_id = p_id
      ORDER BY nozzle_id ASC
      FOR UPDATE
    ) AS sr;

    IF v_reading_count < 1 OR v_incomplete_count > 0 THEN
      RAISE EXCEPTION 'REVIEW|INCOMPLETE_SHIFT|All shift readings must have valid closing values before approval';
    END IF;
    IF v_formula_mismatch_count > 0 THEN
      RAISE EXCEPTION 'REVIEW|INTEGRITY_ERROR|Persisted reading calculations do not match meter readings and snapshotted prices';
    END IF;

    SELECT * INTO v_col_row
    FROM public.shift_collections
    WHERE shift_id = p_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'REVIEW|INCOMPLETE_SHIFT|All collection channels must be recorded before approval';
    END IF;

    IF v_col_row.total_collection IS DISTINCT FROM (v_col_row.cash + v_col_row.upi + v_col_row.card) THEN
      RAISE EXCEPTION 'REVIEW|INTEGRITY_ERROR|Persisted collection total does not match channel sum';
    END IF;

    -- 7. Recalculate authoritative summary using frozen threshold_snapshot and refuse mismatch.
    v_summary := private.compute_reconciliation_summary(
      v_total_sales,
      v_col_row.cash + v_col_row.upi + v_col_row.card,
      v_shift.threshold_snapshot
    );

    IF v_shift.total_sales IS DISTINCT FROM (v_summary ->> 'total_sales')::numeric(20,2)
       OR v_shift.total_collections IS DISTINCT FROM (v_summary ->> 'total_collections')::numeric(20,2)
       OR v_shift.discrepancy IS DISTINCT FROM (v_summary ->> 'discrepancy')::numeric(20,2)
       OR v_shift.is_discrepancy_flagged IS DISTINCT FROM (v_summary -> 'flagged')::boolean THEN
      RAISE EXCEPTION 'REVIEW|INTEGRITY_ERROR|Persisted shift financial summary does not match readings and collections';
    END IF;

    v_before_summary := private.shift_summary_dto(v_shift);
    v_now := GREATEST(
      pg_catalog.clock_timestamp(),
      v_shift.updated_at,
      pg_catalog.coalesce(v_shift.submitted_at, '-infinity'::timestamptz),
      v_col_row.updated_at
    );

    -- 8. Transition SUBMITTED -> APPROVED (permanent immutability guarded by M003 triggers; releases partial unique slot).
    UPDATE public.shifts
    SET status = 'APPROVED'::public.status,
        reviewed_at = v_now,
        reviewed_by = v_actor_id,
        review_remark = v_remark,
        version = v_shift.version + 1,
        updated_at = v_now
    WHERE id = p_id;

    v_after := private.shift_detail_dto(p_id);

    -- 9. Emit SHIFT_APPROVED audit log and record ledger entry under p_request_id.
    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      p_id, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'SHIFT_APPROVED'::public.audit_action, 'SHIFT'::public.audit_entity_type,
      p_id::text, v_before_summary, v_after -> 'shift', v_remark, v_now
    );

    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'approve_shift', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN serialization_failure OR deadlock_detected THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'RETRYABLE', 'message', 'Concurrent update conflict; please retry');
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'REVIEW|%' THEN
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
REVOKE ALL ON FUNCTION public.approve_shift(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated, service_role;

-- Transfer ownership to fuelshift_rpc_owner after revocations complete.
ALTER FUNCTION private.parse_positive_bigid(text) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.parse_review_remark(text) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.audit_dto(public.shift_audit_logs) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.get_manager_pending_reviews(text, integer) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.get_shift_detail(uuid) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.get_shift_audit(uuid, text, integer) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.return_shift(uuid, uuid, integer, text) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.approve_shift(uuid, uuid, integer, text) OWNER TO fuelshift_rpc_owner;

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
    RAISE EXCEPTION 'M006 manager review owner isolation assertion failed';
  END IF;

  IF pg_catalog.has_function_privilege('PUBLIC', 'public.get_manager_pending_reviews(text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_manager_pending_reviews(text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.get_manager_pending_reviews(text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('PUBLIC', 'public.get_shift_detail(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_shift_detail(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.get_shift_detail(uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('PUBLIC', 'public.get_shift_audit(uuid, text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_shift_audit(uuid, text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.get_shift_audit(uuid, text, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('PUBLIC', 'public.return_shift(uuid, uuid, integer, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.return_shift(uuid, uuid, integer, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.return_shift(uuid, uuid, integer, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('PUBLIC', 'public.approve_shift(uuid, uuid, integer, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.approve_shift(uuid, uuid, integer, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.approve_shift(uuid, uuid, integer, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'M006 premature RPC execution grant assertion failed';
  END IF;
END $$;
