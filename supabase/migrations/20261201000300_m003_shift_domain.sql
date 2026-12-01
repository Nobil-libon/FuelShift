-- M003: Shift domain foundation for FuelShift.
-- Target: FuelShift / myejcmouwulpsmwvbbcz. Review and approve separately before remote execution.
-- Executes as a single implicit transaction under postgres via Supabase CLI extended-query batch.
-- Preserves all M001/M002 invariants: dedicated NOLOGIN/NOINHERIT/NOBYPASSRLS function owner,
-- empty fixed search_path, Option A owner membership, JWT claim expression without Auth schema dependency,
-- and zero premature public/authenticated write-RPC exposure before M004.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M003 requires postgres as migration creator';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fuelshift_rpc_owner')
     OR pg_catalog.to_regclass('public.profiles') IS NULL
     OR pg_catalog.to_regclass('public.system_settings') IS NULL
     OR pg_catalog.to_regclass('public.nozzles') IS NULL
     OR pg_catalog.to_regclass('public.shift_audit_logs') IS NULL
     OR pg_catalog.to_regclass('private.mutation_requests') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.system_settings WHERE id = 1) THEN
    RAISE EXCEPTION 'M001/M002 foundation objects missing; cannot apply M003';
  END IF;
  IF EXISTS (SELECT 1 FROM public.shift_audit_logs WHERE shift_id IS NOT NULL) THEN
    RAISE EXCEPTION 'M003 found pre-existing non-null shift_id in shift_audit_logs';
  END IF;
  IF pg_catalog.to_regclass('public.shifts') IS NOT NULL
     OR pg_catalog.to_regclass('public.shift_readings') IS NOT NULL
     OR pg_catalog.to_regclass('public.shift_collections') IS NOT NULL
     OR pg_catalog.to_regprocedure('private.can_read_shift(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'M003 target objects already exist; manual review required';
  END IF;
END $$;

-- Shift parent table: one unresolved shift station-wide enforced by partial unique index.
CREATE TABLE public.shifts (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  shift_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE CHECK (shift_number > 0),
  settings_id smallint NOT NULL DEFAULT 1 REFERENCES public.system_settings(id) ON DELETE RESTRICT CHECK (settings_id = 1),
  attendant_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status public.status NOT NULL DEFAULT 'OPEN'::public.status,
  opened_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  review_remark text CHECK (
    review_remark IS NULL
    OR (review_remark = pg_catalog.btrim(review_remark) AND pg_catalog.char_length(review_remark) BETWEEN 1 AND 500)
  ),
  threshold_snapshot numeric(14,2) NOT NULL CHECK (
    threshold_snapshot <> 'NaN'::pg_catalog.numeric
    AND threshold_snapshot <> 'Infinity'::pg_catalog.numeric
    AND threshold_snapshot <> '-Infinity'::pg_catalog.numeric
    AND threshold_snapshot >= 0
    AND threshold_snapshot <= 999999999999.99
  ),
  total_sales numeric(20,2) CHECK (
    total_sales IS NULL OR (
      total_sales <> 'NaN'::pg_catalog.numeric
      AND total_sales <> 'Infinity'::pg_catalog.numeric
      AND total_sales <> '-Infinity'::pg_catalog.numeric
      AND total_sales >= 0
      AND total_sales <= 999998999999000.00
    )
  ),
  total_collections numeric(20,2) CHECK (
    total_collections IS NULL OR (
      total_collections <> 'NaN'::pg_catalog.numeric
      AND total_collections <> 'Infinity'::pg_catalog.numeric
      AND total_collections <> '-Infinity'::pg_catalog.numeric
      AND total_collections >= 0
      AND total_collections <= 2999999999999.97
    )
  ),
  discrepancy numeric(20,2) CHECK (
    discrepancy IS NULL OR (
      discrepancy <> 'NaN'::pg_catalog.numeric
      AND discrepancy <> 'Infinity'::pg_catalog.numeric
      AND discrepancy <> '-Infinity'::pg_catalog.numeric
      AND discrepancy >= -999998999999000.00
      AND discrepancy <= 2999999999999.97
    )
  ),
  is_discrepancy_flagged boolean,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT chk_shifts_financial_quartet CHECK (
    (total_sales IS NULL AND total_collections IS NULL AND discrepancy IS NULL AND is_discrepancy_flagged IS NULL)
    OR
    (total_sales IS NOT NULL AND total_collections IS NOT NULL AND discrepancy IS NOT NULL AND is_discrepancy_flagged IS NOT NULL
     AND discrepancy = (total_collections - total_sales)
     AND is_discrepancy_flagged = (pg_catalog.abs(discrepancy) > threshold_snapshot))
  ),
  CONSTRAINT chk_shifts_status_metadata CHECK (
    (status = 'OPEN'::public.status
     AND submitted_at IS NULL AND reviewed_at IS NULL AND reviewed_by IS NULL AND review_remark IS NULL)
    OR
    (status = 'SUBMITTED'::public.status
     AND submitted_at IS NOT NULL AND total_sales IS NOT NULL
     AND reviewed_at IS NULL AND reviewed_by IS NULL AND review_remark IS NULL)
    OR
    (status IN ('RETURNED'::public.status, 'APPROVED'::public.status)
     AND submitted_at IS NOT NULL AND total_sales IS NOT NULL
     AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND review_remark IS NOT NULL)
  ),
  CONSTRAINT chk_shifts_chronology CHECK (
    opened_at >= created_at
    AND updated_at >= opened_at
    AND (submitted_at IS NULL OR submitted_at >= opened_at)
    AND (reviewed_at IS NULL OR (submitted_at IS NOT NULL AND reviewed_at >= submitted_at))
  )
);

-- Single unresolved shift per station (OPEN, SUBMITTED, or RETURNED).
CREATE UNIQUE INDEX uq_shifts_one_unresolved
  ON public.shifts (settings_id)
  WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status);
CREATE INDEX idx_shifts_attendant_number_desc ON public.shifts (attendant_id, shift_number DESC);
CREATE INDEX idx_shifts_status_number_desc ON public.shifts (status, shift_number DESC);

ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.shifts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.shifts TO authenticated, fuelshift_rpc_owner;
GRANT INSERT (id, settings_id, attendant_id, status, opened_at, threshold_snapshot, version, created_at, updated_at)
  ON public.shifts TO fuelshift_rpc_owner;
GRANT UPDATE (status, submitted_at, reviewed_at, reviewed_by, review_remark, total_sales, total_collections, discrepancy, is_discrepancy_flagged, version, updated_at)
  ON public.shifts TO fuelshift_rpc_owner;

-- Shift meter readings: immutable nozzle/product/opening/price snapshots and generated totals.
CREATE TABLE public.shift_readings (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  shift_id uuid NOT NULL REFERENCES public.shifts(id) ON DELETE RESTRICT,
  nozzle_id uuid NOT NULL REFERENCES public.nozzles(id) ON DELETE RESTRICT,
  nozzle_code_snapshot text NOT NULL CHECK (
    nozzle_code_snapshot = pg_catalog.btrim(nozzle_code_snapshot)
    AND nozzle_code_snapshot !~ '[\r\n]'
    AND nozzle_code_snapshot ~ '^[A-Z0-9_-]{1,24}$'
  ),
  product_snapshot public.product NOT NULL,
  opening_reading numeric(14,3) NOT NULL CHECK (
    opening_reading <> 'NaN'::pg_catalog.numeric
    AND opening_reading <> 'Infinity'::pg_catalog.numeric
    AND opening_reading <> '-Infinity'::pg_catalog.numeric
    AND opening_reading >= 0
    AND opening_reading <= 999999999.999
  ),
  closing_reading numeric(14,3) CHECK (
    closing_reading IS NULL OR (
      closing_reading <> 'NaN'::pg_catalog.numeric
      AND closing_reading <> 'Infinity'::pg_catalog.numeric
      AND closing_reading <> '-Infinity'::pg_catalog.numeric
      AND closing_reading >= opening_reading
      AND closing_reading <= 999999999.999
    )
  ),
  price_snapshot numeric(10,2) NOT NULL CHECK (
    price_snapshot <> 'NaN'::pg_catalog.numeric
    AND price_snapshot <> 'Infinity'::pg_catalog.numeric
    AND price_snapshot <> '-Infinity'::pg_catalog.numeric
    AND price_snapshot >= 0.01
    AND price_snapshot <= 9999.99
  ),
  litres_sold numeric(14,3) GENERATED ALWAYS AS (closing_reading - opening_reading) STORED,
  sales_amount numeric(20,2) GENERATED ALWAYS AS (
    pg_catalog.round((closing_reading - opening_reading) * price_snapshot, 2)
  ) STORED,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  UNIQUE (shift_id, nozzle_id)
);

CREATE INDEX idx_shift_readings_nozzle_shift ON public.shift_readings (nozzle_id, shift_id);

ALTER TABLE public.shift_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_readings FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.shift_readings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.shift_readings TO authenticated, fuelshift_rpc_owner;
GRANT INSERT (id, shift_id, nozzle_id, nozzle_code_snapshot, product_snapshot, opening_reading, closing_reading, price_snapshot, updated_at)
  ON public.shift_readings TO fuelshift_rpc_owner;
GRANT UPDATE (closing_reading, updated_at)
  ON public.shift_readings TO fuelshift_rpc_owner;

-- Shift collections: all three channels explicit (no default); generated total_collection.
CREATE TABLE public.shift_collections (
  shift_id uuid PRIMARY KEY REFERENCES public.shifts(id) ON DELETE RESTRICT,
  cash numeric(14,2) NOT NULL CHECK (
    cash <> 'NaN'::pg_catalog.numeric
    AND cash <> 'Infinity'::pg_catalog.numeric
    AND cash <> '-Infinity'::pg_catalog.numeric
    AND cash >= 0
    AND cash <= 999999999999.99
  ),
  upi numeric(14,2) NOT NULL CHECK (
    upi <> 'NaN'::pg_catalog.numeric
    AND upi <> 'Infinity'::pg_catalog.numeric
    AND upi <> '-Infinity'::pg_catalog.numeric
    AND upi >= 0
    AND upi <= 999999999999.99
  ),
  card numeric(14,2) NOT NULL CHECK (
    card <> 'NaN'::pg_catalog.numeric
    AND card <> 'Infinity'::pg_catalog.numeric
    AND card <> '-Infinity'::pg_catalog.numeric
    AND card >= 0
    AND card <= 999999999999.99
  ),
  total_collection numeric(20,2) GENERATED ALWAYS AS (cash + upi + card) STORED,
  updated_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

ALTER TABLE public.shift_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_collections FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.shift_collections FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.shift_collections TO authenticated, fuelshift_rpc_owner;
GRANT INSERT (shift_id, cash, upi, card, updated_by, updated_at)
  ON public.shift_collections TO fuelshift_rpc_owner;
GRANT UPDATE (cash, upi, card, updated_by, updated_at)
  ON public.shift_collections TO fuelshift_rpc_owner;

-- Attach audit -> shift FK now that public.shifts exists.
ALTER TABLE public.shift_audit_logs
  ADD CONSTRAINT fk_shift_audit_logs_shift
  FOREIGN KEY (shift_id) REFERENCES public.shifts(id) ON DELETE RESTRICT;

-- Temporary installation privileges for function ownership transfer; all removed below.
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public, private TO fuelshift_rpc_owner;

-- Nonrecursive RLS helper for child tables and shift audit rows.
CREATE FUNCTION private.can_read_shift(p_shift_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_shift_id IS NULL THEN false
    WHEN private.active_role() IS NULL THEN false
    WHEN private.active_role() = 'MANAGER'::public.role THEN true
    ELSE EXISTS (
      SELECT 1 FROM public.shifts AS s
      WHERE s.id = p_shift_id
        AND s.attendant_id = (
          COALESCE(
            NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
            NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
          )::pg_catalog.uuid
        )
    )
  END;
$$;
REVOKE ALL ON FUNCTION private.can_read_shift(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.can_read_shift(uuid) TO authenticated;

-- RLS policies for shifts, shift_readings, shift_collections, and finalized audit read policy.
CREATE POLICY shifts_owner_read ON public.shifts
  FOR SELECT TO fuelshift_rpc_owner USING (true);
CREATE POLICY shifts_owner_insert ON public.shifts
  FOR INSERT TO fuelshift_rpc_owner WITH CHECK (true);
CREATE POLICY shifts_owner_update ON public.shifts
  FOR UPDATE TO fuelshift_rpc_owner USING (true) WITH CHECK (true);
CREATE POLICY shifts_authenticated_read ON public.shifts
  FOR SELECT TO authenticated
  USING (
    private.active_role() IS NOT NULL
    AND (
      private.active_role() = 'MANAGER'::public.role
      OR attendant_id = (
        COALESCE(
          NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
          NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
        )::pg_catalog.uuid
      )
    )
  );

CREATE POLICY shift_readings_owner_read ON public.shift_readings
  FOR SELECT TO fuelshift_rpc_owner USING (true);
CREATE POLICY shift_readings_owner_insert ON public.shift_readings
  FOR INSERT TO fuelshift_rpc_owner WITH CHECK (true);
CREATE POLICY shift_readings_owner_update ON public.shift_readings
  FOR UPDATE TO fuelshift_rpc_owner USING (true) WITH CHECK (true);
CREATE POLICY shift_readings_authenticated_read ON public.shift_readings
  FOR SELECT TO authenticated
  USING (private.can_read_shift(shift_id));

CREATE POLICY shift_collections_owner_read ON public.shift_collections
  FOR SELECT TO fuelshift_rpc_owner USING (true);
CREATE POLICY shift_collections_owner_insert ON public.shift_collections
  FOR INSERT TO fuelshift_rpc_owner WITH CHECK (true);
CREATE POLICY shift_collections_owner_update ON public.shift_collections
  FOR UPDATE TO fuelshift_rpc_owner USING (true) WITH CHECK (true);
CREATE POLICY shift_collections_authenticated_read ON public.shift_collections
  FOR SELECT TO authenticated
  USING (private.can_read_shift(shift_id));

DROP POLICY shift_audit_logs_authenticated_read ON public.shift_audit_logs;
CREATE POLICY shift_audit_logs_authenticated_read ON public.shift_audit_logs
  FOR SELECT TO authenticated
  USING (
    private.active_role() IS NOT NULL
    AND (
      private.active_role() = 'MANAGER'::public.role
      OR (
        shift_id IS NOT NULL
        AND actor_kind = 'APP'::public.audit_actor_kind
        AND private.can_read_shift(shift_id)
      )
    )
  );

-- Lifecycle and immutability trigger guards (SECURITY INVOKER, empty search_path, no app EXECUTE).
CREATE FUNCTION private.guard_nozzle_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (
      SELECT 1 FROM public.shifts
      WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status)
    ) THEN
      RAISE EXCEPTION 'cannot create nozzle while a shift is unresolved';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.product IS DISTINCT FROM OLD.product
     OR NEW.initial_reading IS DISTINCT FROM OLD.initial_reading THEN
    IF EXISTS (
      SELECT 1 FROM public.shifts
      WHERE status IN ('OPEN'::public.status, 'SUBMITTED'::public.status, 'RETURNED'::public.status)
    ) THEN
      RAISE EXCEPTION 'cannot alter nozzle membership or identity while a shift is unresolved';
    END IF;
  END IF;

  IF NEW.code IS DISTINCT FROM OLD.code
     OR NEW.product IS DISTINCT FROM OLD.product
     OR NEW.initial_reading IS DISTINCT FROM OLD.initial_reading THEN
    IF EXISTS (SELECT 1 FROM public.shift_readings WHERE nozzle_id = OLD.id) THEN
      RAISE EXCEPTION 'nozzle code, product, and initial_reading are immutable after first use';
    END IF;
  END IF;

  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.guard_nozzle_lifecycle() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_nozzle_lifecycle
  BEFORE INSERT OR UPDATE ON public.nozzles
  FOR EACH ROW EXECUTE FUNCTION private.guard_nozzle_lifecycle();

CREATE FUNCTION private.guard_shifts_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_reading_count integer;
  v_incomplete_count integer;
  v_expected_sales numeric(20,2);
  v_expected_collections numeric(20,2);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shift deletion is prohibited';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN'::public.status OR NEW.version <> 1 THEN
      RAISE EXCEPTION 'shifts must insert in OPEN status with version 1';
    END IF;
    IF NEW.submitted_at IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.review_remark IS NOT NULL
       OR NEW.total_sales IS NOT NULL
       OR NEW.total_collections IS NOT NULL
       OR NEW.discrepancy IS NOT NULL
       OR NEW.is_discrepancy_flagged IS NOT NULL THEN
      RAISE EXCEPTION 'new shift cannot contain submission, review, or summary values';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'APPROVED'::public.status THEN
    RAISE EXCEPTION 'approved shifts are immutable';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.shift_number IS DISTINCT FROM OLD.shift_number
     OR NEW.settings_id IS DISTINCT FROM OLD.settings_id
     OR NEW.attendant_id IS DISTINCT FROM OLD.attendant_id
     OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
     OR NEW.threshold_snapshot IS DISTINCT FROM OLD.threshold_snapshot
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'shift identity, ownership, opened_at, and threshold_snapshot are immutable';
  END IF;

  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'shift version must increment by exactly 1';
  END IF;

  IF NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION 'shift updated_at regression is prohibited';
  END IF;

  IF NOT (
    (OLD.status = 'OPEN'::public.status AND NEW.status IN ('OPEN'::public.status, 'SUBMITTED'::public.status))
    OR (OLD.status = 'SUBMITTED'::public.status AND NEW.status IN ('RETURNED'::public.status, 'APPROVED'::public.status))
    OR (OLD.status = 'RETURNED'::public.status AND NEW.status IN ('RETURNED'::public.status, 'SUBMITTED'::public.status))
  ) THEN
    RAISE EXCEPTION 'illegal shift status transition from % to %', OLD.status, NEW.status;
  END IF;

  IF OLD.status = 'RETURNED'::public.status AND NEW.status = 'RETURNED'::public.status THEN
    IF NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
       OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
       OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.review_remark IS DISTINCT FROM OLD.review_remark THEN
      RAISE EXCEPTION 'draft edit on returned shift must preserve prior review metadata';
    END IF;
  END IF;

  IF OLD.status = 'SUBMITTED'::public.status AND NEW.status IN ('RETURNED'::public.status, 'APPROVED'::public.status) THEN
    IF NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
       OR NEW.total_sales IS DISTINCT FROM OLD.total_sales
       OR NEW.total_collections IS DISTINCT FROM OLD.total_collections
       OR NEW.discrepancy IS DISTINCT FROM OLD.discrepancy
       OR NEW.is_discrepancy_flagged IS DISTINCT FROM OLD.is_discrepancy_flagged THEN
      RAISE EXCEPTION 'manager review cannot alter submission timestamp or financial summary';
    END IF;
  END IF;

  IF NEW.status IN ('SUBMITTED'::public.status, 'APPROVED'::public.status) THEN
    SELECT pg_catalog.count(*)::integer,
           pg_catalog.count(*) FILTER (WHERE sr.closing_reading IS NULL)::integer,
           pg_catalog.coalesce(pg_catalog.sum(sr.sales_amount), 0.00)::numeric(20,2)
      INTO v_reading_count, v_incomplete_count, v_expected_sales
    FROM public.shift_readings AS sr
    WHERE sr.shift_id = OLD.id;

    IF v_reading_count < 1 OR v_incomplete_count > 0 THEN
      RAISE EXCEPTION 'complete shift readings are required before %', NEW.status;
    END IF;

    SELECT sc.total_collection
      INTO v_expected_collections
    FROM public.shift_collections AS sc
    WHERE sc.shift_id = OLD.id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'shift collections are required before %', NEW.status;
    END IF;

    IF NEW.total_sales IS DISTINCT FROM v_expected_sales
       OR NEW.total_collections IS DISTINCT FROM v_expected_collections
       OR NEW.discrepancy IS DISTINCT FROM (v_expected_collections - v_expected_sales)
       OR NEW.is_discrepancy_flagged IS DISTINCT FROM (pg_catalog.abs(v_expected_collections - v_expected_sales) > NEW.threshold_snapshot) THEN
      RAISE EXCEPTION 'shift financial summary does not match persisted readings and collections';
    END IF;
  END IF;

  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.guard_shifts_mutation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_shifts_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION private.guard_shifts_mutation();

CREATE FUNCTION private.guard_shift_readings_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_parent_status public.status;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shift_readings deletion is prohibited';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT s.status INTO v_parent_status
    FROM public.shifts AS s
    WHERE s.id = NEW.shift_id
    FOR UPDATE;
    IF NOT FOUND OR v_parent_status <> 'OPEN'::public.status THEN
      RAISE EXCEPTION 'shift_readings can only be inserted while parent shift is OPEN';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.shift_id IS DISTINCT FROM OLD.shift_id
     OR NEW.nozzle_id IS DISTINCT FROM OLD.nozzle_id
     OR NEW.nozzle_code_snapshot IS DISTINCT FROM OLD.nozzle_code_snapshot
     OR NEW.product_snapshot IS DISTINCT FROM OLD.product_snapshot
     OR NEW.opening_reading IS DISTINCT FROM OLD.opening_reading
     OR NEW.price_snapshot IS DISTINCT FROM OLD.price_snapshot THEN
    RAISE EXCEPTION 'shift_readings snapshot and identity columns are immutable';
  END IF;

  IF NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION 'shift_readings updated_at regression is prohibited';
  END IF;

  SELECT s.status INTO v_parent_status
  FROM public.shifts AS s
  WHERE s.id = OLD.shift_id
  FOR UPDATE;
  IF NOT FOUND OR v_parent_status NOT IN ('OPEN'::public.status, 'RETURNED'::public.status) THEN
    RAISE EXCEPTION 'shift_readings can only be updated while parent shift is OPEN or RETURNED';
  END IF;

  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.guard_shift_readings_mutation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_shift_readings_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.shift_readings
  FOR EACH ROW EXECUTE FUNCTION private.guard_shift_readings_mutation();

CREATE FUNCTION private.guard_shift_collections_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_parent_status public.status;
  v_caller_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shift_collections deletion is prohibited';
  END IF;

  v_caller_id := (
    COALESCE(
      NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
      NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
    )::pg_catalog.uuid
  );
  IF v_caller_id IS NULL OR NEW.updated_by IS DISTINCT FROM v_caller_id THEN
    RAISE EXCEPTION 'shift_collections updated_by must match authenticated caller';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.shift_id IS DISTINCT FROM OLD.shift_id THEN
      RAISE EXCEPTION 'shift_collections shift_id is immutable';
    END IF;
    IF NEW.updated_at < OLD.updated_at THEN
      RAISE EXCEPTION 'shift_collections updated_at regression is prohibited';
    END IF;
  END IF;

  SELECT s.status INTO v_parent_status
  FROM public.shifts AS s
  WHERE s.id = NEW.shift_id
  FOR UPDATE;
  IF NOT FOUND OR v_parent_status NOT IN ('OPEN'::public.status, 'RETURNED'::public.status) THEN
    RAISE EXCEPTION 'shift_collections can only be written while parent shift is OPEN or RETURNED';
  END IF;

  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.guard_shift_collections_mutation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_shift_collections_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.shift_collections
  FOR EACH ROW EXECUTE FUNCTION private.guard_shift_collections_mutation();

-- Transfer M003 function ownership to fuelshift_rpc_owner after grants/triggers complete.
ALTER FUNCTION private.can_read_shift(uuid) OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.guard_nozzle_lifecycle() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.guard_shifts_mutation() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.guard_shift_readings_mutation() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.guard_shift_collections_mutation() OWNER TO fuelshift_rpc_owner;

REVOKE CREATE ON SCHEMA public, private FROM fuelshift_rpc_owner;
REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;

-- Preserve M001 Option A membership, owner isolation, and FK/RLS invariants.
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
    RAISE EXCEPTION 'M003 owner isolation assertion failed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'shift_audit_logs' AND con.conname = 'fk_shift_audit_logs_shift'
  ) THEN
    RAISE EXCEPTION 'M003 shift_audit_logs FK assertion failed';
  END IF;
END $$;
