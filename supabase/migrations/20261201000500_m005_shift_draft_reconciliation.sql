-- M005 (M4 milestone component): Attendant draft save, meter/reconciliation previews, and shift submission.
-- Target: FuelShift / myejcmouwulpsmwvbbcz. Review and approve separately before remote execution.
-- Executes as a single implicit transaction under postgres via Supabase CLI extended-query batch.
-- Preserves all M001-M004 invariants: dedicated NOLOGIN/NOINHERIT/NOBYPASSRLS function owner,
-- empty fixed search_path, Option A owner membership, JWT claim expression without Auth schema dependency,
-- and NO premature authenticated EXECUTE grants until the final security-completion milestone.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M005 draft/reconciliation component requires postgres as migration creator';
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
     OR pg_catalog.to_regprocedure('private.parse_strict_decimal(text, integer, integer)') IS NULL
     OR pg_catalog.to_regprocedure('private.shift_summary_dto(public.shifts)') IS NULL
     OR pg_catalog.to_regprocedure('private.reading_dto(public.shift_readings)') IS NULL
     OR pg_catalog.to_regprocedure('private.collection_dto(public.shift_collections)') IS NULL
     OR pg_catalog.to_regprocedure('private.shift_detail_dto(uuid)') IS NULL THEN
    RAISE EXCEPTION 'M001-M004 foundation objects missing; cannot apply M005 draft/reconciliation component';
  END IF;
  IF pg_catalog.to_regprocedure('private.compute_reconciliation_summary(numeric, numeric, numeric)') IS NOT NULL
     OR pg_catalog.to_regprocedure('private.canonicalize_draft_payload(uuid, integer, jsonb, jsonb)') IS NOT NULL
     OR pg_catalog.to_regprocedure('private.evaluate_shift_draft_bundle(public.shifts, jsonb, jsonb, boolean)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.preview_meter_sales(uuid, integer, jsonb)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.preview_reconciliation(uuid, integer, jsonb, jsonb)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.submit_shift(uuid, uuid, integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'M005 draft/reconciliation functions already exist; manual review required';
  END IF;
END $$;

-- Temporary installation privileges for function ownership transfer; all removed below.
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public, private TO fuelshift_rpc_owner;

-- Shared exact reconciliation summary helper (used by previews, save_shift_draft, and submit_shift).
CREATE FUNCTION private.compute_reconciliation_summary(
  p_total_sales numeric,
  p_total_collections numeric,
  p_threshold numeric
) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_sales numeric(20,2);
  v_collections numeric(20,2);
  v_threshold numeric(14,2);
  v_discrepancy numeric(20,2);
  v_shortage numeric(20,2);
  v_excess numeric(20,2);
  v_flagged boolean;
BEGIN
  v_sales := p_total_sales::numeric(20,2);
  v_collections := p_total_collections::numeric(20,2);
  v_threshold := p_threshold::numeric(14,2);
  v_discrepancy := v_collections - v_sales;
  v_shortage := GREATEST(-v_discrepancy, 0.00);
  v_excess := GREATEST(v_discrepancy, 0.00);
  -- Strictly greater than threshold; exact equality is NOT flagged.
  v_flagged := pg_catalog.abs(v_discrepancy) > v_threshold;

  RETURN pg_catalog.jsonb_build_object(
    'total_sales', v_sales::text,
    'total_collections', v_collections::text,
    'discrepancy', v_discrepancy::text,
    'shortage', v_shortage::text,
    'excess', v_excess::text,
    'threshold', v_threshold::text,
    'flagged', v_flagged
  );
END
$$;
REVOKE ALL ON FUNCTION private.compute_reconciliation_summary(numeric, numeric, numeric) FROM PUBLIC, anon, authenticated, service_role;

-- Pure syntax/scale canonicalizer for save_shift_draft idempotency before state checks.
CREATE FUNCTION private.canonicalize_draft_payload(
  p_id uuid,
  p_expected_version integer,
  p_readings jsonb,
  p_collections jsonb
) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_item jsonb;
  v_key text;
  v_key_count integer;
  v_nozzle_text text;
  v_nozzle_id uuid;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_closing numeric(14,3);
  v_cash numeric(14,2);
  v_upi numeric(14,2);
  v_card numeric(14,2);
  v_sorted_readings jsonb;
BEGIN
  IF p_id IS NULL OR p_expected_version IS NULL OR p_expected_version <= 0 THEN
    RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Valid shift id and positive expected_version are required';
  END IF;

  IF p_readings IS NULL OR pg_catalog.jsonb_typeof(p_readings) <> 'array' OR pg_catalog.jsonb_array_length(p_readings) = 0 THEN
    RAISE EXCEPTION 'DRAFT|INVALID_INPUT|p_readings must be a non-empty array';
  END IF;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_readings) LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Each reading entry must be an object';
    END IF;

    v_key_count := 0;
    FOR v_key IN SELECT pg_catalog.jsonb_object_keys(v_item) LOOP
      v_key_count := v_key_count + 1;
      IF v_key NOT IN ('nozzle_id', 'closing') THEN
        RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Unsupported field in reading entry';
      END IF;
    END LOOP;
    IF v_key_count <> 2 OR NOT (v_item ? 'nozzle_id' AND v_item ? 'closing') THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Each reading entry must contain nozzle_id and closing';
    END IF;

    IF pg_catalog.jsonb_typeof(v_item -> 'nozzle_id') <> 'string'
       OR pg_catalog.jsonb_typeof(v_item -> 'closing') <> 'string' THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|nozzle_id and closing must be strings';
    END IF;

    v_nozzle_text := v_item ->> 'nozzle_id';
    IF v_nozzle_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       OR v_nozzle_text ~ '[\r\n]' THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Invalid nozzle_id UUID';
    END IF;
    v_nozzle_id := v_nozzle_text::pg_catalog.uuid;
    IF v_nozzle_id = ANY(v_seen) THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Duplicate nozzle_id in readings';
    END IF;
    v_seen := pg_catalog.array_append(v_seen, v_nozzle_id);

    v_closing := private.parse_strict_decimal(v_item ->> 'closing', 9, 3);
    IF v_closing IS NULL OR v_closing < 0 OR v_closing > 999999999.999 THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Closing reading must be a valid decimal string up to 999999999.999';
    END IF;
  END LOOP;

  IF p_collections IS NULL OR pg_catalog.jsonb_typeof(p_collections) <> 'object' THEN
    RAISE EXCEPTION 'DRAFT|INVALID_INPUT|p_collections must be an object';
  END IF;

  v_key_count := 0;
  FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_collections) LOOP
    v_key_count := v_key_count + 1;
    IF v_key NOT IN ('cash', 'upi', 'card') THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Unsupported field in collections object';
    END IF;
  END LOOP;
  IF v_key_count <> 3 OR NOT (p_collections ? 'cash' AND p_collections ? 'upi' AND p_collections ? 'card') THEN
    RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Collections must explicitly provide cash, upi, and card';
  END IF;

  IF pg_catalog.jsonb_typeof(p_collections -> 'cash') <> 'string'
     OR pg_catalog.jsonb_typeof(p_collections -> 'upi') <> 'string'
     OR pg_catalog.jsonb_typeof(p_collections -> 'card') <> 'string' THEN
    RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Collection channel values must be decimal strings';
  END IF;

  v_cash := private.parse_strict_decimal(p_collections ->> 'cash', 12, 2);
  v_upi := private.parse_strict_decimal(p_collections ->> 'upi', 12, 2);
  v_card := private.parse_strict_decimal(p_collections ->> 'card', 12, 2);
  IF v_cash IS NULL OR v_upi IS NULL OR v_card IS NULL
     OR v_cash < 0 OR v_cash > 999999999999.99
     OR v_upi < 0 OR v_upi > 999999999999.99
     OR v_card < 0 OR v_card > 999999999999.99 THEN
    RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Collection amounts must be nonnegative decimal strings up to 999999999999.99';
  END IF;

  SELECT pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'nozzle_id', (elem ->> 'nozzle_id')::pg_catalog.uuid::text,
      'closing', private.parse_strict_decimal(elem ->> 'closing', 9, 3)::numeric(14,3)::text
    )
    ORDER BY (elem ->> 'nozzle_id')::pg_catalog.uuid ASC
  )
  INTO v_sorted_readings
  FROM pg_catalog.jsonb_array_elements(p_readings) AS elem;

  RETURN pg_catalog.jsonb_build_object(
    'id', p_id::text,
    'expected_version', p_expected_version,
    'readings', v_sorted_readings,
    'collections', pg_catalog.jsonb_build_object(
      'cash', v_cash::text,
      'upi', v_upi::text,
      'card', v_card::text
    )
  );
END
$$;
REVOKE ALL ON FUNCTION private.canonicalize_draft_payload(uuid, integer, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Shared validator and calculator for preview_meter_sales, preview_reconciliation, and save_shift_draft.
CREATE FUNCTION private.evaluate_shift_draft_bundle(
  p_shift public.shifts,
  p_readings jsonb,
  p_collections jsonb,
  p_require_collections boolean
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_expected_count integer;
  v_item jsonb;
  v_key text;
  v_key_count integer;
  v_nozzle_text text;
  v_nozzle_id uuid;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_sr public.shift_readings%ROWTYPE;
  v_closing numeric(14,3);
  v_litres numeric(14,3);
  v_sales numeric(20,2);
  v_total_litres numeric(16,3) := 0.000;
  v_total_sales numeric(20,2) := 0.00;
  v_cash numeric(14,2);
  v_upi numeric(14,2);
  v_card numeric(14,2);
  v_total_collections numeric(20,2);
  v_summary jsonb := NULL;
  v_dto_collections jsonb := NULL;
  v_dto_readings jsonb;
  v_readings_map jsonb := '{}'::pg_catalog.jsonb;
BEGIN
  IF p_readings IS NULL OR pg_catalog.jsonb_typeof(p_readings) <> 'array' THEN
    RAISE EXCEPTION 'DRAFT|INVALID_INPUT|p_readings must be an array';
  END IF;

  SELECT pg_catalog.count(*)::integer INTO v_expected_count
  FROM public.shift_readings
  WHERE shift_id = p_shift.id;

  IF v_expected_count < 1 THEN
    RAISE EXCEPTION 'DRAFT|INTEGRITY_ERROR|Shift has no reading snapshots';
  END IF;

  IF pg_catalog.jsonb_array_length(p_readings) <> v_expected_count THEN
    RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Readings must include every shift nozzle exactly once';
  END IF;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_readings) LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Each reading entry must be an object';
    END IF;

    v_key_count := 0;
    FOR v_key IN SELECT pg_catalog.jsonb_object_keys(v_item) LOOP
      v_key_count := v_key_count + 1;
      IF v_key NOT IN ('nozzle_id', 'closing') THEN
        RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Unsupported field in reading entry';
      END IF;
    END LOOP;
    IF v_key_count <> 2 OR NOT (v_item ? 'nozzle_id' AND v_item ? 'closing') THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Each reading entry must contain nozzle_id and closing';
    END IF;

    IF pg_catalog.jsonb_typeof(v_item -> 'nozzle_id') <> 'string'
       OR pg_catalog.jsonb_typeof(v_item -> 'closing') <> 'string' THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|nozzle_id and closing must be strings';
    END IF;

    v_nozzle_text := v_item ->> 'nozzle_id';
    IF v_nozzle_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       OR v_nozzle_text ~ '[\r\n]' THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Invalid nozzle_id UUID';
    END IF;
    v_nozzle_id := v_nozzle_text::pg_catalog.uuid;
    IF v_nozzle_id = ANY(v_seen) THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Duplicate nozzle_id in readings';
    END IF;
    v_seen := pg_catalog.array_append(v_seen, v_nozzle_id);

    SELECT * INTO v_sr
    FROM public.shift_readings
    WHERE shift_id = p_shift.id AND nozzle_id = v_nozzle_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Nozzle does not belong to this shift';
    END IF;

    v_closing := private.parse_strict_decimal(v_item ->> 'closing', 9, 3);
    IF v_closing IS NULL OR v_closing < 0 OR v_closing > 999999999.999 THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Closing reading must be a valid decimal string up to 999999999.999';
    END IF;
    IF v_closing < v_sr.opening_reading THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Closing reading cannot be lower than opening reading';
    END IF;

    v_litres := v_closing - v_sr.opening_reading;
    v_sales := pg_catalog.round(v_litres * v_sr.price_snapshot, 2);
    v_total_litres := v_total_litres + v_litres;
    v_total_sales := v_total_sales + v_sales;

    v_readings_map := v_readings_map || pg_catalog.jsonb_build_object(
      v_nozzle_id::text,
      pg_catalog.jsonb_build_object(
        'nozzle_id', v_nozzle_id,
        'code', v_sr.nozzle_code_snapshot,
        'product', v_sr.product_snapshot,
        'opening', v_sr.opening_reading::text,
        'closing', v_closing::text,
        'price', v_sr.price_snapshot::text,
        'litres', v_litres::text,
        'sales', v_sales::text
      )
    );
  END LOOP;

  SELECT pg_catalog.jsonb_agg(v_readings_map -> (sr.nozzle_id::text) ORDER BY sr.nozzle_id ASC)
    INTO v_dto_readings
  FROM public.shift_readings AS sr
  WHERE sr.shift_id = p_shift.id;

  IF p_require_collections THEN
    IF p_collections IS NULL OR pg_catalog.jsonb_typeof(p_collections) <> 'object' THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|p_collections must be an object';
    END IF;

    v_key_count := 0;
    FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_collections) LOOP
      v_key_count := v_key_count + 1;
      IF v_key NOT IN ('cash', 'upi', 'card') THEN
        RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Unsupported field in collections object';
      END IF;
    END LOOP;
    IF v_key_count <> 3 OR NOT (p_collections ? 'cash' AND p_collections ? 'upi' AND p_collections ? 'card') THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Collections must explicitly provide cash, upi, and card';
    END IF;

    IF pg_catalog.jsonb_typeof(p_collections -> 'cash') <> 'string'
       OR pg_catalog.jsonb_typeof(p_collections -> 'upi') <> 'string'
       OR pg_catalog.jsonb_typeof(p_collections -> 'card') <> 'string' THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Collection channel values must be decimal strings';
    END IF;

    v_cash := private.parse_strict_decimal(p_collections ->> 'cash', 12, 2);
    v_upi := private.parse_strict_decimal(p_collections ->> 'upi', 12, 2);
    v_card := private.parse_strict_decimal(p_collections ->> 'card', 12, 2);
    IF v_cash IS NULL OR v_upi IS NULL OR v_card IS NULL
       OR v_cash < 0 OR v_cash > 999999999999.99
       OR v_upi < 0 OR v_upi > 999999999999.99
       OR v_card < 0 OR v_card > 999999999999.99 THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Collection amounts must be nonnegative decimal strings up to 999999999999.99';
    END IF;

    v_total_collections := v_cash + v_upi + v_card;
    v_dto_collections := pg_catalog.jsonb_build_object(
      'cash', v_cash::text,
      'upi', v_upi::text,
      'card', v_card::text,
      'total', v_total_collections::text
    );
    v_summary := private.compute_reconciliation_summary(
      v_total_sales,
      v_total_collections,
      p_shift.threshold_snapshot
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'readings', v_dto_readings,
    'total_litres', v_total_litres::text,
    'total_sales', v_total_sales::text,
    'collections', v_dto_collections,
    'summary', v_summary
  );
END
$$;
REVOKE ALL ON FUNCTION private.evaluate_shift_draft_bundle(public.shifts, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Read-only meter sales preview (F-02): no payment, discrepancy, threshold, persistence, audit, or ledger.
CREATE FUNCTION public.preview_meter_sales(
  p_id uuid,
  p_expected_version integer,
  p_readings jsonb
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_shift public.shifts%ROWTYPE;
  v_eval jsonb;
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
  IF v_actor_role IS NULL OR v_actor_role <> 'ATTENDANT'::public.role THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Access denied');
  END IF;

  IF p_id IS NULL OR p_expected_version IS NULL OR p_expected_version <= 0 THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Valid shift id and positive expected_version are required');
  END IF;

  SELECT * INTO v_shift FROM public.shifts WHERE id = p_id;
  IF NOT FOUND OR v_shift.attendant_id <> v_actor_id THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Shift not found');
  END IF;

  IF v_shift.status NOT IN ('OPEN'::public.status, 'RETURNED'::public.status) THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_STATE', 'message', 'Shift is not editable');
  END IF;

  IF v_shift.version <> p_expected_version THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'STALE_VERSION', 'message', 'Shift version is out of date');
  END IF;

  BEGIN
    v_eval := private.evaluate_shift_draft_bundle(v_shift, p_readings, NULL, false);
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'data', pg_catalog.jsonb_build_object(
        'id', v_shift.id,
        'version', v_shift.version,
        'readings', v_eval -> 'readings',
        'total_litres', v_eval ->> 'total_litres',
        'total_sales', v_eval ->> 'total_sales'
      )
    );
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'DRAFT|%' THEN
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
REVOKE ALL ON FUNCTION public.preview_meter_sales(uuid, integer, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Read-only reconciliation preview (F-02): shares evaluation helper and adds explicit payment channels.
CREATE FUNCTION public.preview_reconciliation(
  p_id uuid,
  p_expected_version integer,
  p_readings jsonb,
  p_collections jsonb
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_shift public.shifts%ROWTYPE;
  v_eval jsonb;
  v_summary jsonb;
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
  IF v_actor_role IS NULL OR v_actor_role <> 'ATTENDANT'::public.role THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Access denied');
  END IF;

  IF p_id IS NULL OR p_expected_version IS NULL OR p_expected_version <= 0 THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Valid shift id and positive expected_version are required');
  END IF;

  SELECT * INTO v_shift FROM public.shifts WHERE id = p_id;
  IF NOT FOUND OR v_shift.attendant_id <> v_actor_id THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Shift not found');
  END IF;

  IF v_shift.status NOT IN ('OPEN'::public.status, 'RETURNED'::public.status) THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_STATE', 'message', 'Shift is not editable');
  END IF;

  IF v_shift.version <> p_expected_version THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'STALE_VERSION', 'message', 'Shift version is out of date');
  END IF;

  BEGIN
    v_eval := private.evaluate_shift_draft_bundle(v_shift, p_readings, p_collections, true);
    v_summary := v_eval -> 'summary';
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'data', pg_catalog.jsonb_build_object(
        'id', v_shift.id,
        'version', v_shift.version,
        'readings', v_eval -> 'readings',
        'total_litres', v_eval ->> 'total_litres',
        'total_sales', v_eval ->> 'total_sales',
        'collections', v_eval -> 'collections',
        'total_collections', v_summary ->> 'total_collections',
        'discrepancy', v_summary ->> 'discrepancy',
        'shortage', v_summary ->> 'shortage',
        'excess', v_summary ->> 'excess',
        'threshold', v_summary ->> 'threshold',
        'flagged', v_summary -> 'flagged'
      )
    );
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'DRAFT|%' THEN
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
REVOKE ALL ON FUNCTION public.preview_reconciliation(uuid, integer, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Attendant draft save mutation: station -> parent -> children lock order, atomic audit + ledger.
CREATE FUNCTION public.save_shift_draft(
  p_request_id uuid,
  p_id uuid,
  p_expected_version integer,
  p_readings jsonb,
  p_collections jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_settings public.system_settings%ROWTYPE;
  v_canonical jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
  v_before_readings jsonb;
  v_before_col_row public.shift_collections%ROWTYPE;
  v_before_collections jsonb := NULL;
  v_eval jsonb;
  v_summary jsonb;
  v_reading_elem jsonb;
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
      RAISE EXCEPTION 'DRAFT|CONFIG_MISSING|Station settings missing';
    END IF;

    -- 2. Verify active ATTENDANT after lock, before replay lookup.
    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'ATTENDANT'::public.role THEN
      RAISE EXCEPTION 'DRAFT|FORBIDDEN|Access denied';
    END IF;

    IF p_request_id IS NULL OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid THEN
      RAISE EXCEPTION 'DRAFT|INVALID_INPUT|Valid request_id is required';
    END IF;

    v_canonical := private.canonicalize_draft_payload(p_id, p_expected_version, p_readings, p_collections);

    SELECT * INTO v_existing
    FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'save_shift_draft' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'DRAFT|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    -- 3. Lock parent shift and verify ownership, editable state, and optimistic version.
    SELECT * INTO v_shift FROM public.shifts WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_shift.attendant_id <> v_actor_id THEN
      RAISE EXCEPTION 'DRAFT|NOT_FOUND|Shift not found';
    END IF;

    IF v_shift.status NOT IN ('OPEN'::public.status, 'RETURNED'::public.status) THEN
      RAISE EXCEPTION 'DRAFT|INVALID_STATE|Shift is not editable';
    END IF;

    IF v_shift.version <> p_expected_version THEN
      RAISE EXCEPTION 'DRAFT|STALE_VERSION|Shift version is out of date';
    END IF;

    -- 4. Lock children in stable order and capture before snapshots.
    SELECT pg_catalog.coalesce(
      pg_catalog.jsonb_agg(private.reading_dto(sr) ORDER BY sr.nozzle_id ASC),
      '[]'::pg_catalog.jsonb
    )
    INTO v_before_readings
    FROM (
      SELECT * FROM public.shift_readings
      WHERE shift_id = p_id
      ORDER BY nozzle_id ASC
      FOR UPDATE
    ) AS sr;

    SELECT * INTO v_before_col_row
    FROM public.shift_collections
    WHERE shift_id = p_id
    FOR UPDATE;
    IF FOUND THEN
      v_before_collections := private.collection_dto(v_before_col_row);
    END IF;

    -- 5. Validate complete bundle and compute authoritative totals.
    v_eval := private.evaluate_shift_draft_bundle(v_shift, p_readings, p_collections, true);
    v_summary := v_eval -> 'summary';
    v_now := GREATEST(
      pg_catalog.clock_timestamp(),
      v_shift.updated_at,
      pg_catalog.coalesce(v_before_col_row.updated_at, '-infinity'::timestamptz)
    );

    -- 6. Apply child reading closings in nozzle_id ASC order.
    FOR v_reading_elem IN
      SELECT value FROM pg_catalog.jsonb_array_elements(v_canonical -> 'readings')
    LOOP
      UPDATE public.shift_readings
      SET closing_reading = (v_reading_elem ->> 'closing')::numeric(14,3),
          updated_at = v_now
      WHERE shift_id = p_id
        AND nozzle_id = (v_reading_elem ->> 'nozzle_id')::pg_catalog.uuid;
    END LOOP;

    -- 7. Upsert explicit collections.
    INSERT INTO public.shift_collections (
      shift_id, cash, upi, card, updated_by, updated_at
    ) VALUES (
      p_id,
      (v_canonical -> 'collections' ->> 'cash')::numeric(14,2),
      (v_canonical -> 'collections' ->> 'upi')::numeric(14,2),
      (v_canonical -> 'collections' ->> 'card')::numeric(14,2),
      v_actor_id,
      v_now
    )
    ON CONFLICT (shift_id) DO UPDATE
    SET cash = EXCLUDED.cash,
        upi = EXCLUDED.upi,
        card = EXCLUDED.card,
        updated_by = EXCLUDED.updated_by,
        updated_at = EXCLUDED.updated_at;

    -- 8. Update parent summary quartet and bump version (preserving status and prior review metadata).
    UPDATE public.shifts
    SET total_sales = (v_summary ->> 'total_sales')::numeric(20,2),
        total_collections = (v_summary ->> 'total_collections')::numeric(20,2),
        discrepancy = (v_summary ->> 'discrepancy')::numeric(20,2),
        is_discrepancy_flagged = (v_summary -> 'flagged')::boolean,
        version = v_shift.version + 1,
        updated_at = v_now
    WHERE id = p_id;

    v_after := private.shift_detail_dto(p_id);

    -- 9. Emit two distinct audit actions under the same request_id.
    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      p_id, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'READINGS_UPDATED'::public.audit_action, 'SHIFT'::public.audit_entity_type,
      p_id::text,
      pg_catalog.jsonb_build_object('readings', v_before_readings),
      pg_catalog.jsonb_build_object('readings', v_after -> 'readings'),
      NULL,
      v_now
    ), (
      p_id, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'COLLECTIONS_UPDATED'::public.audit_action, 'SHIFT'::public.audit_entity_type,
      p_id::text,
      pg_catalog.jsonb_build_object(
        'collections', v_before_collections,
        'total_sales', v_shift.total_sales::text,
        'total_collections', v_shift.total_collections::text,
        'discrepancy', v_shift.discrepancy::text,
        'flagged', v_shift.is_discrepancy_flagged
      ),
      pg_catalog.jsonb_build_object(
        'collections', v_after -> 'collections',
        'total_sales', v_after -> 'shift' ->> 'total_sales',
        'total_collections', v_after -> 'shift' ->> 'total_collections',
        'discrepancy', v_after -> 'shift' ->> 'discrepancy',
        'flagged', v_after -> 'shift' -> 'flagged'
      ),
      NULL,
      v_now
    );

    -- 10. Record successful mutation in private idempotency ledger.
    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'save_shift_draft', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN serialization_failure OR deadlock_detected THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'RETRYABLE', 'message', 'Concurrent update conflict; please retry');
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'DRAFT|%' THEN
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
REVOKE ALL ON FUNCTION public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Attendant shift submission mutation: validates complete persisted draft, recomputes summary,
-- transitions OPEN/RETURNED -> SUBMITTED, clears prior review metadata, and records audit + ledger.
CREATE FUNCTION public.submit_shift(
  p_request_id uuid,
  p_id uuid,
  p_expected_version integer
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_settings public.system_settings%ROWTYPE;
  v_canonical jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
  v_reading_count integer;
  v_incomplete_count integer;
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
    SELECT * INTO v_settings FROM public.system_settings WHERE id = 1 FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUBMIT|CONFIG_MISSING|Station settings missing';
    END IF;

    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'ATTENDANT'::public.role THEN
      RAISE EXCEPTION 'SUBMIT|FORBIDDEN|Access denied';
    END IF;

    IF p_request_id IS NULL
       OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid
       OR p_id IS NULL
       OR p_expected_version IS NULL
       OR p_expected_version <= 0 THEN
      RAISE EXCEPTION 'SUBMIT|INVALID_INPUT|Valid request_id, shift id, and positive expected_version are required';
    END IF;

    v_canonical := pg_catalog.jsonb_build_object(
      'id', p_id::text,
      'expected_version', p_expected_version
    );

    SELECT * INTO v_existing
    FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'submit_shift' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'SUBMIT|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    SELECT * INTO v_shift FROM public.shifts WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_shift.attendant_id <> v_actor_id THEN
      RAISE EXCEPTION 'SUBMIT|NOT_FOUND|Shift not found';
    END IF;

    IF v_shift.status NOT IN ('OPEN'::public.status, 'RETURNED'::public.status) THEN
      RAISE EXCEPTION 'SUBMIT|INVALID_STATE|Shift cannot be submitted in current state';
    END IF;

    IF v_shift.version <> p_expected_version THEN
      RAISE EXCEPTION 'SUBMIT|STALE_VERSION|Shift version is out of date';
    END IF;

    SELECT pg_catalog.count(*)::integer,
           pg_catalog.count(*) FILTER (WHERE sr.closing_reading IS NULL)::integer,
           pg_catalog.coalesce(pg_catalog.sum(sr.sales_amount), 0.00)::numeric(20,2)
      INTO v_reading_count, v_incomplete_count, v_total_sales
    FROM (
      SELECT * FROM public.shift_readings
      WHERE shift_id = p_id
      ORDER BY nozzle_id ASC
      FOR UPDATE
    ) AS sr;

    IF v_reading_count < 1 OR v_incomplete_count > 0 THEN
      RAISE EXCEPTION 'SUBMIT|INCOMPLETE_SHIFT|All shift readings must have valid closing values before submitting';
    END IF;

    SELECT * INTO v_col_row
    FROM public.shift_collections
    WHERE shift_id = p_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUBMIT|INCOMPLETE_SHIFT|All collection channels must be saved before submitting';
    END IF;

    v_summary := private.compute_reconciliation_summary(
      v_total_sales,
      v_col_row.total_collection,
      v_shift.threshold_snapshot
    );
    v_before_summary := private.shift_summary_dto(v_shift);
    v_now := GREATEST(
      pg_catalog.clock_timestamp(),
      v_shift.updated_at,
      v_col_row.updated_at
    );

    UPDATE public.shifts
    SET status = 'SUBMITTED'::public.status,
        submitted_at = v_now,
        reviewed_at = NULL,
        reviewed_by = NULL,
        review_remark = NULL,
        total_sales = (v_summary ->> 'total_sales')::numeric(20,2),
        total_collections = (v_summary ->> 'total_collections')::numeric(20,2),
        discrepancy = (v_summary ->> 'discrepancy')::numeric(20,2),
        is_discrepancy_flagged = (v_summary -> 'flagged')::boolean,
        version = v_shift.version + 1,
        updated_at = v_now
    WHERE id = p_id;

    v_after := private.shift_detail_dto(p_id);

    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      p_id, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'SHIFT_SUBMITTED'::public.audit_action, 'SHIFT'::public.audit_entity_type,
      p_id::text, v_before_summary, v_after -> 'shift', NULL, v_now
    );

    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'submit_shift', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN serialization_failure OR deadlock_detected THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'RETRYABLE', 'message', 'Concurrent update conflict; please retry');
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'SUBMIT|%' THEN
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
REVOKE ALL ON FUNCTION public.submit_shift(uuid, uuid, integer) FROM PUBLIC, anon, authenticated, service_role;

-- Transfer ownership to fuelshift_rpc_owner after revocations complete.
ALTER FUNCTION private.compute_reconciliation_summary(numeric, numeric, numeric) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.canonicalize_draft_payload(uuid, integer, jsonb, jsonb) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.evaluate_shift_draft_bundle(public.shifts, jsonb, jsonb, boolean) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.preview_meter_sales(uuid, integer, jsonb) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.preview_reconciliation(uuid, integer, jsonb, jsonb) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.submit_shift(uuid, uuid, integer) OWNER TO fuelshift_rpc_owner;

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
    RAISE EXCEPTION 'M005 draft/reconciliation owner isolation assertion failed';
  END IF;

  IF pg_catalog.has_function_privilege('public', 'public.preview_meter_sales(uuid, integer, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.preview_meter_sales(uuid, integer, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.preview_meter_sales(uuid, integer, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.preview_reconciliation(uuid, integer, jsonb, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.preview_reconciliation(uuid, integer, jsonb, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.preview_reconciliation(uuid, integer, jsonb, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.submit_shift(uuid, uuid, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.submit_shift(uuid, uuid, integer)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.submit_shift(uuid, uuid, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'M005 premature RPC execution grant assertion failed';
  END IF;
END $$;
