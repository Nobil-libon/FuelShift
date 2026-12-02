-- M008 (M7 security completion): Final application-role EXECUTE grants for the 20 reviewed public RPCs.
-- Target: FuelShift / myejcmouwulpsmwvbbcz. Review and approve separately before remote execution.
-- Executes as a single implicit transaction under postgres via Supabase CLI extended-query batch.
-- Design rules:
--   1. Only grants EXECUTE to `authenticated` on the 20 architecture-defined public RPCs (and confirms
--      the 2 private RLS policy helpers required by M001/M003 row-level policies).
--   2. Keeps PUBLIC, anon, and service_role revoked on all 20 public RPCs and all 25 private functions.
--   3. Keeps all 23 internal private helpers and trigger functions completely inaccessible to authenticated.
--   4. Does NOT alter function ownership (remains fuelshift_rpc_owner), RLS policies, triggers, or table ACLs.

DO $$
DECLARE
  v_sig text;
  v_required_procs text[] := ARRAY[
    -- 20 Public RPCs
    'public.get_my_profile()',
    'public.set_threshold(uuid, text)',
    'public.change_price(uuid, uuid, text)',
    'public.create_nozzle(uuid, text, public.product, text, text)',
    'public.update_nozzle(uuid, uuid, jsonb)',
    'public.open_shift(uuid)',
    'public.get_station_availability()',
    'public.get_current_shift()',
    'public.preview_meter_sales(uuid, integer, jsonb)',
    'public.preview_reconciliation(uuid, integer, jsonb, jsonb)',
    'public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)',
    'public.submit_shift(uuid, uuid, integer)',
    'public.get_manager_pending_reviews(text, integer)',
    'public.get_shift_detail(uuid)',
    'public.get_shift_audit(uuid, text, integer)',
    'public.return_shift(uuid, uuid, integer, text)',
    'public.approve_shift(uuid, uuid, integer, text)',
    'public.get_dashboard()',
    'public.get_active_nozzles(text, integer)',
    'public.get_shift_history(public.status, text, integer)',
    -- 2 Private RLS Policy Helpers
    'private.active_role()',
    'private.can_read_shift(uuid)',
    -- 23 Internal Private Helpers & Trigger Functions
    'private.guard_profile_mutation()',
    'private.guard_system_settings_mutation()',
    'private.guard_nozzles_mutation()',
    'private.guard_append_only()',
    'private.parse_strict_decimal(text, integer, integer)',
    'private.nozzle_dto(public.nozzles)',
    'private.settings_dto(public.system_settings)',
    'private.guard_nozzle_lifecycle()',
    'private.guard_shifts_mutation()',
    'private.guard_shift_readings_mutation()',
    'private.guard_shift_collections_mutation()',
    'private.iso_utc(timestamptz)',
    'private.shift_summary_dto(public.shifts)',
    'private.reading_dto(public.shift_readings)',
    'private.collection_dto(public.shift_collections)',
    'private.shift_detail_dto(uuid)',
    'private.resolve_nozzle_opening(uuid)',
    'private.compute_reconciliation_summary(numeric, numeric, numeric)',
    'private.canonicalize_draft_payload(uuid, integer, jsonb, jsonb)',
    'private.evaluate_shift_draft_bundle(public.shifts, jsonb, jsonb, boolean)',
    'private.parse_positive_bigid(text)',
    'private.parse_review_remark(text)',
    'private.audit_dto(public.shift_audit_logs)'
  ];
BEGIN
  IF current_user <> 'postgres' OR session_user <> 'postgres' THEN
    RAISE EXCEPTION 'M008 permission completion requires postgres as migration creator';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fuelshift_rpc_owner') THEN
    RAISE EXCEPTION 'fuelshift_rpc_owner role missing; cannot apply M008 grants';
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
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles r
       WHERE r.rolname = 'fuelshift_rpc_owner'
         AND NOT r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolbypassrls
         AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
         AND NOT r.rolreplication
     ) THEN
    RAISE EXCEPTION 'M008 precondition failed: unexpected fuelshift_rpc_owner membership or isolation state';
  END IF;

  FOREACH v_sig IN ARRAY v_required_procs LOOP
    IF pg_catalog.to_regprocedure(v_sig) IS NULL THEN
      RAISE EXCEPTION 'Required function missing before M008 grant completion: %', v_sig;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles owner_role ON owner_role.oid = p.proowner
      WHERE p.oid = pg_catalog.to_regprocedure(v_sig)
        AND owner_role.rolname = 'fuelshift_rpc_owner'
    ) THEN
      RAISE EXCEPTION 'M008 precondition failed: expected owner fuelshift_rpc_owner for %', v_sig;
    END IF;
  END LOOP;

  IF (
    SELECT pg_catalog.count(*)
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  ) <> 20 THEN
    RAISE EXCEPTION 'Unexpected public function count; expected exactly 20 FuelShift RPCs';
  END IF;
END $$;

-- =============================================================================
-- Scoped owner role switch: add temporary postgres-granted SET membership only
-- for function REVOKE/GRANT statements, preserving supabase_admin's M001 row.
-- =============================================================================
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
SET ROLE fuelshift_rpc_owner;

DO $$
BEGIN
  IF current_user <> 'fuelshift_rpc_owner' OR session_user <> 'postgres' THEN
    RAISE EXCEPTION 'M008 failed to switch active role to fuelshift_rpc_owner (current_user=%, session_user=%)', current_user, session_user;
  END IF;
END $$;

-- =============================================================================
-- 1. Re-assert zero access to internal private helpers and trigger functions.
-- =============================================================================
REVOKE ALL ON FUNCTION private.guard_profile_mutation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_system_settings_mutation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_nozzles_mutation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_append_only() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.parse_strict_decimal(text, integer, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.nozzle_dto(public.nozzles) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.settings_dto(public.system_settings) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_nozzle_lifecycle() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_shifts_mutation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_shift_readings_mutation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_shift_collections_mutation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.iso_utc(timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.shift_summary_dto(public.shifts) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.reading_dto(public.shift_readings) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.collection_dto(public.shift_collections) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.shift_detail_dto(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.resolve_nozzle_opening(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.compute_reconciliation_summary(numeric, numeric, numeric) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.canonicalize_draft_payload(uuid, integer, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.evaluate_shift_draft_bundle(public.shifts, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.parse_positive_bigid(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.parse_review_remark(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.audit_dto(public.shift_audit_logs) FROM PUBLIC, anon, authenticated, service_role;

-- =============================================================================
-- 2. Re-assert RLS policy helper ACLs (authenticated only, never PUBLIC/anon/service_role).
-- =============================================================================
REVOKE ALL ON FUNCTION private.active_role() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.active_role() TO authenticated;

REVOKE ALL ON FUNCTION private.can_read_shift(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.can_read_shift(uuid) TO authenticated;

-- =============================================================================
-- 3. Revoke PUBLIC/anon/service_role and grant EXECUTE to authenticated on
--    each individually audited public RPC (no premature escalation).
-- =============================================================================

-- M001 Profile read (both active ATTENDANT and MANAGER; own JWT sub only).
REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated;

-- M002 Configuration mutations (internal check: active MANAGER + singleton lock + idempotency + audit).
REVOKE ALL ON FUNCTION public.set_threshold(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_threshold(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.change_price(uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.change_price(uuid, uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.create_nozzle(uuid, text, public.product, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_nozzle(uuid, text, public.product, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.update_nozzle(uuid, uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_nozzle(uuid, uuid, jsonb) TO authenticated;

-- M004 Shift opening & station/current reads.
-- open_shift: active ATTENDANT only + singleton lock + unresolved check + idempotency + audit.
REVOKE ALL ON FUNCTION public.open_shift(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.open_shift(uuid) TO authenticated;

-- get_station_availability: active ATTENDANT or MANAGER; returns generic {available: boolean} only.
REVOKE ALL ON FUNCTION public.get_station_availability() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_station_availability() TO authenticated;

-- get_current_shift: MANAGER sees station unresolved; ATTENDANT sees own unresolved only.
REVOKE ALL ON FUNCTION public.get_current_shift() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_current_shift() TO authenticated;

-- M005 Draft previews, draft save, and shift submission (all internal: active owner ATTENDANT + editable state + version).
REVOKE ALL ON FUNCTION public.preview_meter_sales(uuid, integer, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.preview_meter_sales(uuid, integer, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.preview_reconciliation(uuid, integer, jsonb, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.preview_reconciliation(uuid, integer, jsonb, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_shift(uuid, uuid, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.submit_shift(uuid, uuid, integer) TO authenticated;

-- M006 Manager review queue, shift detail, audit trail, return, and approval.
-- get_manager_pending_reviews, return_shift, approve_shift: active MANAGER only.
REVOKE ALL ON FUNCTION public.get_manager_pending_reviews(text, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_manager_pending_reviews(text, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.get_shift_detail(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_shift_detail(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_shift_audit(uuid, text, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_shift_audit(uuid, text, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.return_shift(uuid, uuid, integer, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.return_shift(uuid, uuid, integer, text) TO authenticated;

REVOKE ALL ON FUNCTION public.approve_shift(uuid, uuid, integer, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.approve_shift(uuid, uuid, integer, text) TO authenticated;

-- M007 Dashboard, nozzles, and shift history reads (internal role/owner branching).
REVOKE ALL ON FUNCTION public.get_dashboard() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_dashboard() TO authenticated;

REVOKE ALL ON FUNCTION public.get_active_nozzles(text, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_active_nozzles(text, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.get_shift_history(public.status, text, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_shift_history(public.status, text, integer) TO authenticated;

-- =============================================================================
-- Revert active role and remove only the temporary postgres-granted membership.
-- =============================================================================
RESET ROLE;
REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;

-- =============================================================================
-- 4. Final Security Completion Assertions (fail transaction on any drift).
-- =============================================================================
DO $$
DECLARE
  v_sig text;
  v_public_rpcs text[] := ARRAY[
    'public.get_my_profile()',
    'public.set_threshold(uuid, text)',
    'public.change_price(uuid, uuid, text)',
    'public.create_nozzle(uuid, text, public.product, text, text)',
    'public.update_nozzle(uuid, uuid, jsonb)',
    'public.open_shift(uuid)',
    'public.get_station_availability()',
    'public.get_current_shift()',
    'public.preview_meter_sales(uuid, integer, jsonb)',
    'public.preview_reconciliation(uuid, integer, jsonb, jsonb)',
    'public.save_shift_draft(uuid, uuid, integer, jsonb, jsonb)',
    'public.submit_shift(uuid, uuid, integer)',
    'public.get_manager_pending_reviews(text, integer)',
    'public.get_shift_detail(uuid)',
    'public.get_shift_audit(uuid, text, integer)',
    'public.return_shift(uuid, uuid, integer, text)',
    'public.approve_shift(uuid, uuid, integer, text)',
    'public.get_dashboard()',
    'public.get_active_nozzles(text, integer)',
    'public.get_shift_history(public.status, text, integer)'
  ];
  v_rls_helpers text[] := ARRAY[
    'private.active_role()',
    'private.can_read_shift(uuid)'
  ];
  v_internal_privates text[] := ARRAY[
    'private.guard_profile_mutation()',
    'private.guard_system_settings_mutation()',
    'private.guard_nozzles_mutation()',
    'private.guard_append_only()',
    'private.parse_strict_decimal(text, integer, integer)',
    'private.nozzle_dto(public.nozzles)',
    'private.settings_dto(public.system_settings)',
    'private.guard_nozzle_lifecycle()',
    'private.guard_shifts_mutation()',
    'private.guard_shift_readings_mutation()',
    'private.guard_shift_collections_mutation()',
    'private.iso_utc(timestamptz)',
    'private.shift_summary_dto(public.shifts)',
    'private.reading_dto(public.shift_readings)',
    'private.collection_dto(public.shift_collections)',
    'private.shift_detail_dto(uuid)',
    'private.resolve_nozzle_opening(uuid)',
    'private.compute_reconciliation_summary(numeric, numeric, numeric)',
    'private.canonicalize_draft_payload(uuid, integer, jsonb, jsonb)',
    'private.evaluate_shift_draft_bundle(public.shifts, jsonb, jsonb, boolean)',
    'private.parse_positive_bigid(text)',
    'private.parse_review_remark(text)',
    'private.audit_dto(public.shift_audit_logs)'
  ];
  v_tbl text;
  v_tables text[] := ARRAY[
    'public.profiles',
    'public.system_settings',
    'public.nozzles',
    'public.shifts',
    'public.shift_readings',
    'public.shift_collections',
    'public.shift_audit_logs',
    'private.mutation_requests'
  ];
BEGIN
  IF current_user <> 'postgres' OR session_user <> 'postgres' THEN
    RAISE EXCEPTION 'M008 failed to restore role to postgres (current_user=%, session_user=%)', current_user, session_user;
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
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles r
       WHERE r.rolname = 'fuelshift_rpc_owner'
         AND NOT r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolbypassrls
         AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
         AND NOT r.rolreplication
     ) THEN
    RAISE EXCEPTION 'M008 owner isolation assertion failed';
  END IF;

  FOREACH v_sig IN ARRAY v_public_rpcs LOOP
    IF pg_catalog.has_function_privilege('public', v_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('anon', v_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('service_role', v_sig, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'M008 public RPC ACL assertion failed for %', v_sig;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles owner_role ON owner_role.oid = p.proowner
      WHERE p.oid = pg_catalog.to_regprocedure(v_sig)
        AND owner_role.rolname = 'fuelshift_rpc_owner'
        AND p.prosecdef IS TRUE
        AND 'search_path=""' = ANY (p.proconfig)
    ) THEN
      RAISE EXCEPTION 'M008 public RPC ownership or search_path assertion failed for %', v_sig;
    END IF;
  END LOOP;

  FOREACH v_sig IN ARRAY v_rls_helpers LOOP
    IF pg_catalog.has_function_privilege('public', v_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('anon', v_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('service_role', v_sig, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'M008 RLS helper ACL assertion failed for %', v_sig;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles owner_role ON owner_role.oid = p.proowner
      WHERE p.oid = pg_catalog.to_regprocedure(v_sig)
        AND owner_role.rolname = 'fuelshift_rpc_owner'
        AND p.prosecdef IS TRUE
        AND 'search_path=""' = ANY (p.proconfig)
    ) THEN
      RAISE EXCEPTION 'M008 RLS helper ownership or search_path assertion failed for %', v_sig;
    END IF;
  END LOOP;

  FOREACH v_sig IN ARRAY v_internal_privates LOOP
    IF pg_catalog.has_function_privilege('public', v_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('anon', v_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('service_role', v_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'M008 private function leakage detected for %', v_sig;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles owner_role ON owner_role.oid = p.proowner
      WHERE p.oid = pg_catalog.to_regprocedure(v_sig)
        AND owner_role.rolname = 'fuelshift_rpc_owner'
        AND 'search_path=""' = ANY (p.proconfig)
    ) THEN
      RAISE EXCEPTION 'M008 internal private ownership or search_path assertion failed for %', v_sig;
    END IF;
  END LOOP;

  FOREACH v_tbl IN ARRAY v_tables LOOP
    IF pg_catalog.has_table_privilege('anon', v_tbl, 'SELECT')
       OR pg_catalog.has_table_privilege('anon', v_tbl, 'INSERT')
       OR pg_catalog.has_table_privilege('authenticated', v_tbl, 'INSERT')
       OR pg_catalog.has_table_privilege('authenticated', v_tbl, 'UPDATE')
       OR pg_catalog.has_table_privilege('authenticated', v_tbl, 'DELETE')
       OR pg_catalog.has_table_privilege('authenticated', v_tbl, 'TRUNCATE') THEN
      RAISE EXCEPTION 'M008 direct table privilege assertion failed for %', v_tbl;
    END IF;
  END LOOP;

  IF pg_catalog.has_table_privilege('authenticated', 'private.mutation_requests', 'SELECT') THEN
    RAISE EXCEPTION 'private.mutation_requests must not be readable by authenticated';
  END IF;
END $$;
