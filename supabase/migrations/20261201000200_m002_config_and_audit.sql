-- M002: Configuration and audit foundation for FuelShift.
-- Target: FuelShift / myejcmouwulpsmwvbbcz. Review and approve separately before remote execution.
-- Executes as a single implicit transaction under postgres via Supabase CLI extended-query batch.
-- Preserves all M001 invariants: dedicated NOLOGIN/NOINHERIT/NOBYPASSRLS function owner,
-- empty fixed search_path, Option A owner membership, and JWT claim expression without Auth schema dependency.
-- Configuration RPCs created here remain ungranted to application roles until M004 completes.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M002 requires postgres as migration creator';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fuelshift_rpc_owner')
     OR pg_catalog.to_regclass('public.profiles') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'private')
     OR pg_catalog.to_regprocedure('private.active_role()') IS NULL THEN
    RAISE EXCEPTION 'M001 foundation objects missing; cannot apply M002';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
             WHERE n.nspname = 'public' AND t.typname IN ('product', 'status', 'audit_actor_kind', 'audit_action', 'audit_entity_type'))
     OR pg_catalog.to_regclass('public.system_settings') IS NOT NULL
     OR pg_catalog.to_regclass('public.nozzles') IS NOT NULL
     OR pg_catalog.to_regclass('public.shift_audit_logs') IS NOT NULL
     OR pg_catalog.to_regclass('private.mutation_requests') IS NOT NULL THEN
    RAISE EXCEPTION 'M002 target objects already exist; manual review required';
  END IF;
END $$;

-- Domain and audit enums. Revoke PUBLIC default USAGE before narrow grants.
CREATE TYPE public.product AS ENUM ('PETROL', 'DIESEL');
CREATE TYPE public.status AS ENUM ('OPEN', 'SUBMITTED', 'RETURNED', 'APPROVED');
CREATE TYPE public.audit_actor_kind AS ENUM ('APP', 'ADMIN');
CREATE TYPE public.audit_action AS ENUM (
  'SHIFT_OPENED',
  'READINGS_UPDATED',
  'COLLECTIONS_UPDATED',
  'SHIFT_SUBMITTED',
  'SHIFT_RETURNED',
  'SHIFT_APPROVED',
  'NOZZLE_CREATED',
  'NOZZLE_UPDATED',
  'PRICE_CHANGED',
  'THRESHOLD_CHANGED',
  'PROFILE_PROVISIONED',
  'PROFILE_ACTIVATED',
  'PROFILE_DEACTIVATED',
  'ACCOUNT_RECOVERY'
);
CREATE TYPE public.audit_entity_type AS ENUM ('SHIFT', 'NOZZLE', 'SETTINGS', 'PROFILE');

REVOKE ALL ON TYPE public.product FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TYPE public.status FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TYPE public.audit_actor_kind FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TYPE public.audit_action FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TYPE public.audit_entity_type FROM PUBLIC, anon, authenticated, service_role;

GRANT USAGE ON TYPE public.product TO authenticated, fuelshift_rpc_owner;
GRANT USAGE ON TYPE public.status TO authenticated, fuelshift_rpc_owner;
GRANT USAGE ON TYPE public.audit_actor_kind TO authenticated, fuelshift_rpc_owner;
GRANT USAGE ON TYPE public.audit_action TO authenticated, fuelshift_rpc_owner;
GRANT USAGE ON TYPE public.audit_entity_type TO authenticated, fuelshift_rpc_owner;

-- Singleton station configuration. Seeded once with id=1 and INR 100.00 threshold.
CREATE TABLE public.system_settings (
  id smallint PRIMARY KEY CHECK (id = 1),
  discrepancy_threshold numeric(14,2) NOT NULL CHECK (
    discrepancy_threshold <> 'NaN'::pg_catalog.numeric
    AND discrepancy_threshold <> 'Infinity'::pg_catalog.numeric
    AND discrepancy_threshold <> '-Infinity'::pg_catalog.numeric
    AND discrepancy_threshold >= 0
    AND discrepancy_threshold <= 999999999999.99
  ),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

INSERT INTO public.system_settings (id, discrepancy_threshold, updated_by)
VALUES (1, 100.00, NULL);

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.system_settings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.system_settings TO authenticated, fuelshift_rpc_owner;
GRANT UPDATE (discrepancy_threshold, updated_by, updated_at) ON public.system_settings TO fuelshift_rpc_owner;

CREATE POLICY system_settings_owner_read ON public.system_settings
  FOR SELECT TO fuelshift_rpc_owner USING (true);
CREATE POLICY system_settings_owner_update ON public.system_settings
  FOR UPDATE TO fuelshift_rpc_owner USING (id = 1) WITH CHECK (id = 1);
CREATE POLICY system_settings_authenticated_read ON public.system_settings
  FOR SELECT TO authenticated USING (private.active_role() IS NOT NULL);

-- Nozzle master. Normalized uppercase ASCII code unique across active and inactive nozzles.
CREATE TABLE public.nozzles (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (
    code = pg_catalog.btrim(code)
    AND code !~ '[\r\n]'
    AND code ~ '^[A-Z0-9_-]{1,24}$'
  ),
  product public.product NOT NULL,
  price_per_litre numeric(10,2) NOT NULL CHECK (
    price_per_litre <> 'NaN'::pg_catalog.numeric
    AND price_per_litre <> 'Infinity'::pg_catalog.numeric
    AND price_per_litre <> '-Infinity'::pg_catalog.numeric
    AND price_per_litre >= 0.01
    AND price_per_litre <= 9999.99
  ),
  initial_reading numeric(14,3) NOT NULL CHECK (
    initial_reading <> 'NaN'::pg_catalog.numeric
    AND initial_reading <> 'Infinity'::pg_catalog.numeric
    AND initial_reading <> '-Infinity'::pg_catalog.numeric
    AND initial_reading >= 0
    AND initial_reading <= 999999999.999
  ),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

CREATE INDEX idx_nozzles_active_code ON public.nozzles (code) WHERE is_active = true;

ALTER TABLE public.nozzles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nozzles FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.nozzles FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.nozzles TO authenticated, fuelshift_rpc_owner;
GRANT INSERT (id, code, product, price_per_litre, initial_reading, is_active, created_by, created_at, updated_at)
  ON public.nozzles TO fuelshift_rpc_owner;
GRANT UPDATE (code, product, initial_reading, is_active, price_per_litre, updated_at)
  ON public.nozzles TO fuelshift_rpc_owner;

CREATE POLICY nozzles_owner_read ON public.nozzles
  FOR SELECT TO fuelshift_rpc_owner USING (true);
CREATE POLICY nozzles_owner_insert ON public.nozzles
  FOR INSERT TO fuelshift_rpc_owner WITH CHECK (true);
CREATE POLICY nozzles_owner_update ON public.nozzles
  FOR UPDATE TO fuelshift_rpc_owner USING (true) WITH CHECK (true);
CREATE POLICY nozzles_authenticated_read ON public.nozzles
  FOR SELECT TO authenticated
  USING (private.active_role() IS NOT NULL
         AND (is_active = true OR private.active_role() = 'MANAGER'::public.role));

-- Append-only audit table. shift_id FK to public.shifts is attached in M003.
-- Attendant per-shift policy is finalized in M003 once public.shifts exists.
CREATE TABLE public.shift_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY CHECK (id > 0),
  shift_id uuid,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  actor_kind public.audit_actor_kind NOT NULL,
  operator_ref text CHECK (
    operator_ref IS NULL
    OR (operator_ref = pg_catalog.btrim(operator_ref) AND pg_catalog.char_length(operator_ref) BETWEEN 1 AND 120)
  ),
  request_id uuid NOT NULL CHECK (request_id <> '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid),
  action public.audit_action NOT NULL,
  entity_type public.audit_entity_type NOT NULL,
  entity_id text NOT NULL CHECK (
    entity_id = pg_catalog.btrim(entity_id)
    AND pg_catalog.char_length(entity_id) BETWEEN 1 AND 100
  ),
  before_data jsonb,
  after_data jsonb,
  remark text CHECK (
    remark IS NULL
    OR (remark = pg_catalog.btrim(remark) AND pg_catalog.char_length(remark) BETWEEN 1 AND 500)
  ),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT chk_audit_actor_consistency CHECK (
    (actor_kind = 'APP'::public.audit_actor_kind AND actor_id IS NOT NULL AND operator_ref IS NULL)
    OR
    (actor_kind = 'ADMIN'::public.audit_actor_kind AND actor_id IS NULL AND operator_ref IS NOT NULL)
  ),
  CONSTRAINT chk_audit_action_entity_consistency CHECK (
    (actor_kind = 'APP'::public.audit_actor_kind AND action IN (
      'SHIFT_OPENED'::public.audit_action,
      'READINGS_UPDATED'::public.audit_action,
      'COLLECTIONS_UPDATED'::public.audit_action,
      'SHIFT_SUBMITTED'::public.audit_action,
      'SHIFT_RETURNED'::public.audit_action,
      'SHIFT_APPROVED'::public.audit_action
    ) AND entity_type = 'SHIFT'::public.audit_entity_type AND shift_id IS NOT NULL)
    OR
    (actor_kind = 'APP'::public.audit_actor_kind AND action IN (
      'NOZZLE_CREATED'::public.audit_action,
      'NOZZLE_UPDATED'::public.audit_action,
      'PRICE_CHANGED'::public.audit_action
    ) AND entity_type = 'NOZZLE'::public.audit_entity_type AND shift_id IS NULL)
    OR
    (actor_kind = 'APP'::public.audit_actor_kind AND action = 'THRESHOLD_CHANGED'::public.audit_action
     AND entity_type = 'SETTINGS'::public.audit_entity_type AND shift_id IS NULL)
    OR
    (actor_kind = 'ADMIN'::public.audit_actor_kind AND action IN (
      'PROFILE_PROVISIONED'::public.audit_action,
      'PROFILE_ACTIVATED'::public.audit_action,
      'PROFILE_DEACTIVATED'::public.audit_action,
      'ACCOUNT_RECOVERY'::public.audit_action
    ) AND entity_type = 'PROFILE'::public.audit_entity_type AND shift_id IS NULL)
  )
);

CREATE UNIQUE INDEX uq_shift_audit_logs_app_event
  ON public.shift_audit_logs (actor_id, request_id, action, entity_id)
  WHERE actor_kind = 'APP'::public.audit_actor_kind;
CREATE UNIQUE INDEX uq_shift_audit_logs_admin_event
  ON public.shift_audit_logs (request_id, action, entity_id)
  WHERE actor_kind = 'ADMIN'::public.audit_actor_kind;
CREATE INDEX idx_shift_audit_logs_shift_id_desc
  ON public.shift_audit_logs (shift_id, id DESC);
CREATE INDEX idx_shift_audit_logs_created_at_id_desc
  ON public.shift_audit_logs (created_at DESC, id DESC);

ALTER TABLE public.shift_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_audit_logs FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.shift_audit_logs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.shift_audit_logs TO authenticated, fuelshift_rpc_owner;
GRANT INSERT (shift_id, actor_id, actor_kind, operator_ref, request_id, action, entity_type, entity_id, before_data, after_data, remark, created_at)
  ON public.shift_audit_logs TO fuelshift_rpc_owner;

CREATE POLICY shift_audit_logs_owner_read ON public.shift_audit_logs
  FOR SELECT TO fuelshift_rpc_owner USING (true);
CREATE POLICY shift_audit_logs_owner_insert ON public.shift_audit_logs
  FOR INSERT TO fuelshift_rpc_owner
  WITH CHECK (
    actor_kind = 'APP'::public.audit_actor_kind
    AND operator_ref IS NULL
    AND request_id IS NOT NULL
    AND actor_id = (
      COALESCE(
        NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
        NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
      )::pg_catalog.uuid
    )
  );
CREATE POLICY shift_audit_logs_authenticated_read ON public.shift_audit_logs
  FOR SELECT TO authenticated
  USING (private.active_role() = 'MANAGER'::public.role);

-- Private idempotency ledger (F-08). Never exposed to anon or authenticated.
CREATE TABLE private.mutation_requests (
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL CHECK (request_id <> '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid),
  operation text NOT NULL CHECK (
    operation IN (
      'create_nozzle',
      'update_nozzle',
      'change_price',
      'set_threshold',
      'open_shift',
      'save_shift_draft',
      'submit_shift',
      'return_shift',
      'approve_shift'
    )
  ),
  canonical_input jsonb NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  PRIMARY KEY (actor_id, request_id)
);

ALTER TABLE private.mutation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.mutation_requests FORCE ROW LEVEL SECURITY;

REVOKE ALL ON private.mutation_requests FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT (actor_id, request_id, operation, canonical_input, response, created_at)
  ON private.mutation_requests TO fuelshift_rpc_owner;

CREATE POLICY mutation_requests_owner_read ON private.mutation_requests
  FOR SELECT TO fuelshift_rpc_owner USING (true);
CREATE POLICY mutation_requests_owner_insert ON private.mutation_requests
  FOR INSERT TO fuelshift_rpc_owner
  WITH CHECK (
    actor_id = (
      COALESCE(
        NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
        NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
      )::pg_catalog.uuid
    )
  );

-- Temporary installation privileges for function ownership transfer; all removed below.
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public, private TO fuelshift_rpc_owner;

-- Trigger guards (SECURITY INVOKER, empty search_path, no app EXECUTE).
CREATE FUNCTION private.guard_system_settings_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'DELETE') THEN
    RAISE EXCEPTION 'system_settings insertion and deletion are prohibited';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'system_settings id is immutable';
  END IF;
  IF NEW.updated_by IS NULL THEN
    RAISE EXCEPTION 'system_settings updated_by is required';
  END IF;
  IF NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION 'system_settings timestamp regression is prohibited';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.guard_system_settings_mutation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_system_settings_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.system_settings
  FOR EACH ROW EXECUTE FUNCTION private.guard_system_settings_mutation();

CREATE FUNCTION private.guard_nozzles_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_active_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'nozzle deletion is prohibited';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_active THEN
      SELECT pg_catalog.count(*)::integer INTO v_active_count
      FROM public.nozzles
      WHERE is_active = true;
      IF v_active_count >= 100 THEN
        RAISE EXCEPTION 'active nozzle limit (100) exceeded';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'nozzle identity and creation metadata are immutable';
  END IF;
  IF NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION 'nozzle timestamp regression is prohibited';
  END IF;
  IF NEW.is_active AND NOT OLD.is_active THEN
    SELECT pg_catalog.count(*)::integer INTO v_active_count
    FROM public.nozzles
    WHERE is_active = true AND id <> OLD.id;
    IF v_active_count >= 100 THEN
      RAISE EXCEPTION 'active nozzle limit (100) exceeded';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.guard_nozzles_mutation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_nozzles_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.nozzles
  FOR EACH ROW EXECUTE FUNCTION private.guard_nozzles_mutation();

CREATE FUNCTION private.guard_append_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; % is prohibited', TG_TABLE_NAME, TG_OP;
END
$$;
REVOKE ALL ON FUNCTION private.guard_append_only() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_shift_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.shift_audit_logs
  FOR EACH ROW EXECUTE FUNCTION private.guard_append_only();
CREATE TRIGGER guard_shift_audit_logs_no_truncate
  BEFORE TRUNCATE ON public.shift_audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION private.guard_append_only();
CREATE TRIGGER guard_mutation_requests_immutable
  BEFORE UPDATE OR DELETE ON private.mutation_requests
  FOR EACH ROW EXECUTE FUNCTION private.guard_append_only();
CREATE TRIGGER guard_mutation_requests_no_truncate
  BEFORE TRUNCATE ON private.mutation_requests
  FOR EACH STATEMENT EXECUTE FUNCTION private.guard_append_only();

-- Private decimal and DTO serialization helpers (owned by fuelshift_rpc_owner, no app EXECUTE).
CREATE FUNCTION private.parse_strict_decimal(p_raw text, p_max_int_digits integer, p_max_scale integer) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_pattern text;
BEGIN
  IF p_raw IS NULL OR p_max_int_digits < 1 OR p_max_scale < 0 THEN
    RETURN NULL;
  END IF;
  v_pattern := '^[0-9]{1,' || p_max_int_digits::text || '}(\.[0-9]{1,' || p_max_scale::text || '})?$';
  IF p_raw !~ v_pattern OR p_raw ~ '[\r\n]' THEN
    RETURN NULL;
  END IF;
  RETURN p_raw::pg_catalog.numeric;
END
$$;
REVOKE ALL ON FUNCTION private.parse_strict_decimal(text, integer, integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.nozzle_dto(p_row public.nozzles) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'id', p_row.id,
    'code', p_row.code,
    'product', p_row.product,
    'price_per_litre', pg_catalog.to_char(p_row.price_per_litre, 'FM9990.00'),
    'initial_reading', pg_catalog.to_char(p_row.initial_reading, 'FM999999990.000'),
    'is_active', p_row.is_active,
    'created_by', p_row.created_by,
    'created_at', pg_catalog.to_char(p_row.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'updated_at', pg_catalog.to_char(p_row.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  );
$$;
REVOKE ALL ON FUNCTION private.nozzle_dto(public.nozzles) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.settings_dto(p_row public.system_settings) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'id', p_row.id,
    'discrepancy_threshold', pg_catalog.to_char(p_row.discrepancy_threshold, 'FM999999999990.00'),
    'updated_by', p_row.updated_by,
    'updated_at', pg_catalog.to_char(p_row.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  );
$$;
REVOKE ALL ON FUNCTION private.settings_dto(public.system_settings) FROM PUBLIC, anon, authenticated, service_role;

-- Configuration RPCs (defined in M002 per architecture; ungranted until M004 completes).
CREATE FUNCTION public.set_threshold(p_request_id uuid, p_amount_text text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_amount numeric(14,2);
  v_canonical jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_settings public.system_settings%ROWTYPE;
  v_before jsonb;
  v_after jsonb;
  v_now timestamptz;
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
      RAISE EXCEPTION 'CFG|CONFIG_MISSING|Station settings missing';
    END IF;

    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'MANAGER'::public.role THEN
      RAISE EXCEPTION 'CFG|FORBIDDEN|Access denied';
    END IF;

    IF p_request_id IS NULL OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Valid request_id is required';
    END IF;

    v_amount := private.parse_strict_decimal(p_amount_text, 12, 2);
    IF v_amount IS NULL OR v_amount < 0 OR v_amount > 999999999999.99 THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Threshold must be a nonnegative decimal string up to 999999999999.99';
    END IF;

    v_canonical := pg_catalog.jsonb_build_object('amount', pg_catalog.to_char(v_amount, 'FM999999999990.00'));
    SELECT * INTO v_existing FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'set_threshold' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'CFG|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    v_before := private.settings_dto(v_settings);
    v_now := GREATEST(pg_catalog.clock_timestamp(), v_settings.updated_at);

    UPDATE public.system_settings
    SET discrepancy_threshold = v_amount,
        updated_by = v_actor_id,
        updated_at = v_now
    WHERE id = 1
    RETURNING * INTO v_settings;

    v_after := private.settings_dto(v_settings);

    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      NULL, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'THRESHOLD_CHANGED'::public.audit_action, 'SETTINGS'::public.audit_entity_type,
      '1', v_before, v_after, NULL, v_now
    );

    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'set_threshold', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'CFG|%' THEN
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
REVOKE ALL ON FUNCTION public.set_threshold(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.change_price(p_request_id uuid, p_id uuid, p_price_text text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_price numeric(10,2);
  v_canonical jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_settings public.system_settings%ROWTYPE;
  v_nozzle public.nozzles%ROWTYPE;
  v_before jsonb;
  v_after jsonb;
  v_now timestamptz;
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
      RAISE EXCEPTION 'CFG|CONFIG_MISSING|Station settings missing';
    END IF;

    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'MANAGER'::public.role THEN
      RAISE EXCEPTION 'CFG|FORBIDDEN|Access denied';
    END IF;

    IF p_request_id IS NULL OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid OR p_id IS NULL THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Valid request_id and nozzle id are required';
    END IF;

    v_price := private.parse_strict_decimal(p_price_text, 4, 2);
    IF v_price IS NULL OR v_price < 0.01 OR v_price > 9999.99 THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Price must be a decimal string between 0.01 and 9999.99';
    END IF;

    v_canonical := pg_catalog.jsonb_build_object(
      'id', p_id::text,
      'price', pg_catalog.to_char(v_price, 'FM9990.00')
    );
    SELECT * INTO v_existing FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'change_price' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'CFG|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    SELECT * INTO v_nozzle FROM public.nozzles WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'CFG|NOT_FOUND|Nozzle not found';
    END IF;

    v_before := private.nozzle_dto(v_nozzle);
    v_now := GREATEST(pg_catalog.clock_timestamp(), v_nozzle.updated_at);

    UPDATE public.nozzles
    SET price_per_litre = v_price,
        updated_at = v_now
    WHERE id = p_id
    RETURNING * INTO v_nozzle;

    v_after := private.nozzle_dto(v_nozzle);

    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      NULL, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'PRICE_CHANGED'::public.audit_action, 'NOZZLE'::public.audit_entity_type,
      p_id::text, v_before, v_after, NULL, v_now
    );

    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'change_price', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'CFG|%' THEN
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
REVOKE ALL ON FUNCTION public.change_price(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Membership-altering configuration RPCs reference public.shifts / public.shift_readings
-- via PL/pgSQL late-bound queries and remain ungranted until M004 completes.
CREATE FUNCTION public.create_nozzle(
  p_request_id uuid,
  p_code text,
  p_product public.product,
  p_price_text text,
  p_initial_text text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_code text;
  v_price numeric(10,2);
  v_initial numeric(14,3);
  v_canonical jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_settings public.system_settings%ROWTYPE;
  v_nozzle public.nozzles%ROWTYPE;
  v_active_count integer;
  v_after jsonb;
  v_now timestamptz;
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
      RAISE EXCEPTION 'CFG|CONFIG_MISSING|Station settings missing';
    END IF;

    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'MANAGER'::public.role THEN
      RAISE EXCEPTION 'CFG|FORBIDDEN|Access denied';
    END IF;

    IF p_request_id IS NULL OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid OR p_product IS NULL THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Valid request_id and product are required';
    END IF;

    v_code := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_code, '')));
    IF v_code !~ '^[A-Z0-9_-]{1,24}$' OR v_code ~ '[\r\n]' THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Nozzle code must match [A-Z0-9_-]{1,24}';
    END IF;

    v_price := private.parse_strict_decimal(p_price_text, 4, 2);
    IF v_price IS NULL OR v_price < 0.01 OR v_price > 9999.99 THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Price must be a decimal string between 0.01 and 9999.99';
    END IF;

    v_initial := private.parse_strict_decimal(p_initial_text, 9, 3);
    IF v_initial IS NULL OR v_initial < 0 OR v_initial > 999999999.999 THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Initial reading must be a nonnegative decimal string up to 999999999.999';
    END IF;

    v_canonical := pg_catalog.jsonb_build_object(
      'code', v_code,
      'product', p_product::text,
      'price', pg_catalog.to_char(v_price, 'FM9990.00'),
      'initial_reading', pg_catalog.to_char(v_initial, 'FM999999990.000')
    );
    SELECT * INTO v_existing FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'create_nozzle' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'CFG|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.shifts
      WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status)
    ) THEN
      RAISE EXCEPTION 'CFG|SHIFT_EXISTS|Cannot create nozzle while a shift is unresolved';
    END IF;

    IF EXISTS (SELECT 1 FROM public.nozzles WHERE code = v_code) THEN
      RAISE EXCEPTION 'CFG|DUPLICATE_CODE|Nozzle code already exists';
    END IF;

    SELECT pg_catalog.count(*)::integer INTO v_active_count FROM public.nozzles WHERE is_active = true;
    IF v_active_count >= 100 THEN
      RAISE EXCEPTION 'CFG|NOZZLE_LIMIT|Active nozzle limit (100) reached';
    END IF;

    v_now := pg_catalog.clock_timestamp();

    INSERT INTO public.nozzles (
      code, product, price_per_litre, initial_reading, is_active, created_by, created_at, updated_at
    ) VALUES (
      v_code, p_product, v_price, v_initial, true, v_actor_id, v_now, v_now
    ) RETURNING * INTO v_nozzle;

    v_after := private.nozzle_dto(v_nozzle);

    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      NULL, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'NOZZLE_CREATED'::public.audit_action, 'NOZZLE'::public.audit_entity_type,
      v_nozzle.id::text, NULL, v_after, NULL, v_now
    );

    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'create_nozzle', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'CFG|%' THEN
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
REVOKE ALL ON FUNCTION public.create_nozzle(uuid, text, public.product, text, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.update_nozzle(
  p_request_id uuid,
  p_id uuid,
  p_patch jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role public.role;
  v_key text;
  v_has_code boolean := false;
  v_has_product boolean := false;
  v_has_initial boolean := false;
  v_has_active boolean := false;
  v_has_reactivation boolean := false;
  v_code text;
  v_product public.product;
  v_initial numeric(14,3);
  v_active boolean;
  v_reactivation boolean := false;
  v_canonical jsonb := '{}'::pg_catalog.jsonb;
  v_existing private.mutation_requests%ROWTYPE;
  v_settings public.system_settings%ROWTYPE;
  v_nozzle public.nozzles%ROWTYPE;
  v_before jsonb;
  v_after jsonb;
  v_active_count integer;
  v_remark text := NULL;
  v_now timestamptz;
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
      RAISE EXCEPTION 'CFG|CONFIG_MISSING|Station settings missing';
    END IF;

    v_actor_role := private.active_role();
    IF v_actor_role IS NULL OR v_actor_role <> 'MANAGER'::public.role THEN
      RAISE EXCEPTION 'CFG|FORBIDDEN|Access denied';
    END IF;

    IF p_request_id IS NULL
       OR p_request_id = '00000000-0000-0000-0000-000000000000'::pg_catalog.uuid
       OR p_id IS NULL
       OR p_patch IS NULL
       OR pg_catalog.jsonb_typeof(p_patch) <> 'object' THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Valid request_id, id, and patch object are required';
    END IF;

    FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_patch) LOOP
      IF v_key NOT IN ('code', 'product', 'initial_reading', 'is_active', 'reactivation_verified') THEN
        RAISE EXCEPTION 'CFG|INVALID_INPUT|Unsupported patch field';
      END IF;
    END LOOP;

    v_has_code := p_patch ? 'code';
    v_has_product := p_patch ? 'product';
    v_has_initial := p_patch ? 'initial_reading';
    v_has_active := p_patch ? 'is_active';
    v_has_reactivation := p_patch ? 'reactivation_verified';

    IF NOT (v_has_code OR v_has_product OR v_has_initial OR v_has_active) THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|Empty or attestation-only patch is not allowed';
    END IF;

    IF v_has_code THEN
      IF pg_catalog.jsonb_typeof(p_patch -> 'code') <> 'string' THEN
        RAISE EXCEPTION 'CFG|INVALID_INPUT|code must be a string';
      END IF;
      v_code := pg_catalog.upper(pg_catalog.btrim(p_patch ->> 'code'));
      IF v_code !~ '^[A-Z0-9_-]{1,24}$' OR v_code ~ '[\r\n]' THEN
        RAISE EXCEPTION 'CFG|INVALID_INPUT|Nozzle code must match [A-Z0-9_-]{1,24}';
      END IF;
      v_canonical := v_canonical || pg_catalog.jsonb_build_object('code', v_code);
    END IF;

    IF v_has_product THEN
      IF pg_catalog.jsonb_typeof(p_patch -> 'product') <> 'string'
         OR (p_patch ->> 'product') NOT IN ('PETROL', 'DIESEL') THEN
        RAISE EXCEPTION 'CFG|INVALID_INPUT|product must be PETROL or DIESEL';
      END IF;
      v_product := (p_patch ->> 'product')::public.product;
      v_canonical := v_canonical || pg_catalog.jsonb_build_object('product', v_product::text);
    END IF;

    IF v_has_initial THEN
      IF pg_catalog.jsonb_typeof(p_patch -> 'initial_reading') <> 'string' THEN
        RAISE EXCEPTION 'CFG|INVALID_INPUT|initial_reading must be a decimal string';
      END IF;
      v_initial := private.parse_strict_decimal(p_patch ->> 'initial_reading', 9, 3);
      IF v_initial IS NULL OR v_initial < 0 OR v_initial > 999999999.999 THEN
        RAISE EXCEPTION 'CFG|INVALID_INPUT|initial_reading out of bounds';
      END IF;
      v_canonical := v_canonical || pg_catalog.jsonb_build_object('initial_reading', pg_catalog.to_char(v_initial, 'FM999999990.000'));
    END IF;

    IF v_has_active THEN
      IF pg_catalog.jsonb_typeof(p_patch -> 'is_active') <> 'boolean' THEN
        RAISE EXCEPTION 'CFG|INVALID_INPUT|is_active must be boolean';
      END IF;
      v_active := (p_patch ->> 'is_active')::boolean;
      v_canonical := v_canonical || pg_catalog.jsonb_build_object('is_active', v_active);
    END IF;

    IF v_has_reactivation THEN
      IF pg_catalog.jsonb_typeof(p_patch -> 'reactivation_verified') <> 'boolean' THEN
        RAISE EXCEPTION 'CFG|INVALID_INPUT|reactivation_verified must be boolean';
      END IF;
      v_reactivation := (p_patch ->> 'reactivation_verified')::boolean;
      v_canonical := v_canonical || pg_catalog.jsonb_build_object('reactivation_verified', v_reactivation);
    END IF;

    v_canonical := pg_catalog.jsonb_build_object('id', p_id::text, 'patch', v_canonical);

    SELECT * INTO v_existing FROM private.mutation_requests
    WHERE actor_id = v_actor_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_existing.operation = 'update_nozzle' AND v_existing.canonical_input = v_canonical THEN
        RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_existing.response);
      END IF;
      RAISE EXCEPTION 'CFG|IDEMPOTENCY_CONFLICT|Request ID reused with different operation or parameters';
    END IF;

    SELECT * INTO v_nozzle FROM public.nozzles WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'CFG|NOT_FOUND|Nozzle not found';
    END IF;

    IF v_has_reactivation AND NOT (NOT v_nozzle.is_active AND v_has_active AND v_active = true) THEN
      RAISE EXCEPTION 'CFG|INVALID_INPUT|reactivation_verified is only permitted when reactivating an inactive nozzle';
    END IF;

    IF NOT v_nozzle.is_active AND v_has_active AND v_active = true THEN
      IF NOT v_reactivation THEN
        RAISE EXCEPTION 'CFG|REACTIVATION_REQUIRED|Physical meter verification attestation is required to reactivate a nozzle';
      END IF;
      v_remark := 'Manager attested physical meter matches authoritative baseline';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.shifts
      WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status)
    ) THEN
      RAISE EXCEPTION 'CFG|SHIFT_EXISTS|Cannot modify nozzle definition or membership while a shift is unresolved';
    END IF;

    IF (v_has_code AND v_code IS DISTINCT FROM v_nozzle.code)
       OR (v_has_product AND v_product IS DISTINCT FROM v_nozzle.product)
       OR (v_has_initial AND v_initial IS DISTINCT FROM v_nozzle.initial_reading) THEN
      IF EXISTS (SELECT 1 FROM public.shift_readings WHERE nozzle_id = p_id) THEN
        RAISE EXCEPTION 'CFG|BASELINE_LOCKED|Code, product, and initial_reading are immutable after first shift use';
      END IF;
    END IF;

    IF v_has_code AND v_code IS DISTINCT FROM v_nozzle.code THEN
      IF EXISTS (SELECT 1 FROM public.nozzles WHERE code = v_code AND id <> p_id) THEN
        RAISE EXCEPTION 'CFG|DUPLICATE_CODE|Nozzle code already exists';
      END IF;
    END IF;

    IF NOT v_nozzle.is_active AND v_has_active AND v_active = true THEN
      SELECT pg_catalog.count(*)::integer INTO v_active_count
      FROM public.nozzles
      WHERE is_active = true AND id <> p_id;
      IF v_active_count >= 100 THEN
        RAISE EXCEPTION 'CFG|NOZZLE_LIMIT|Active nozzle limit (100) reached';
      END IF;
    END IF;

    v_before := private.nozzle_dto(v_nozzle);
    v_now := GREATEST(pg_catalog.clock_timestamp(), v_nozzle.updated_at);

    UPDATE public.nozzles
    SET code = CASE WHEN v_has_code THEN v_code ELSE code END,
        product = CASE WHEN v_has_product THEN v_product ELSE product END,
        initial_reading = CASE WHEN v_has_initial THEN v_initial ELSE initial_reading END,
        is_active = CASE WHEN v_has_active THEN v_active ELSE is_active END,
        updated_at = v_now
    WHERE id = p_id
    RETURNING * INTO v_nozzle;

    v_after := private.nozzle_dto(v_nozzle);

    INSERT INTO public.shift_audit_logs (
      shift_id, actor_id, actor_kind, operator_ref, request_id,
      action, entity_type, entity_id, before_data, after_data, remark, created_at
    ) VALUES (
      NULL, v_actor_id, 'APP'::public.audit_actor_kind, NULL, p_request_id,
      'NOZZLE_UPDATED'::public.audit_action, 'NOZZLE'::public.audit_entity_type,
      p_id::text, v_before, v_after, v_remark, v_now
    );

    INSERT INTO private.mutation_requests (
      actor_id, request_id, operation, canonical_input, response, created_at
    ) VALUES (
      v_actor_id, p_request_id, 'update_nozzle', v_canonical, v_after, v_now
    );

    RETURN pg_catalog.jsonb_build_object('ok', true, 'data', v_after);
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM LIKE 'CFG|%' THEN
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
REVOKE ALL ON FUNCTION public.update_nozzle(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Transfer all M002 function ownership to fuelshift_rpc_owner after grants/triggers complete.
ALTER FUNCTION private.guard_system_settings_mutation() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.guard_nozzles_mutation() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.guard_append_only() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.parse_strict_decimal(text, integer, integer) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.nozzle_dto(public.nozzles) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.settings_dto(public.system_settings) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.set_threshold(uuid, text) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.change_price(uuid, uuid, text) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.create_nozzle(uuid, text, public.product, text, text) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.update_nozzle(uuid, uuid, jsonb) OWNER TO fuelshift_rpc_owner;

REVOKE CREATE ON SCHEMA public, private FROM fuelshift_rpc_owner;
REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;

-- Preserve M001 Option A membership, owner isolation, and premature-exposure assertions.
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
    RAISE EXCEPTION 'M002 owner isolation assertion failed';
  END IF;

  IF (SELECT pg_catalog.count(*) FROM public.system_settings WHERE id = 1) <> 1 THEN
    RAISE EXCEPTION 'M002 singleton settings seed assertion failed';
  END IF;

  IF pg_catalog.has_function_privilege('public', 'public.set_threshold(uuid, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.set_threshold(uuid, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.set_threshold(uuid, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.change_price(uuid, uuid, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.change_price(uuid, uuid, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.change_price(uuid, uuid, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.create_nozzle(uuid, text, public.product, text, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.create_nozzle(uuid, text, public.product, text, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.create_nozzle(uuid, text, public.product, text, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.update_nozzle(uuid, uuid, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.update_nozzle(uuid, uuid, jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.update_nozzle(uuid, uuid, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'M002 premature RPC execution grant assertion failed';
  END IF;
END $$;
