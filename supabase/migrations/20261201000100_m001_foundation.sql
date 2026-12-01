-- REVIEW ONLY. Target: FuelShift / myejcmouwulpsmwvbbcz.
-- Never run without explicit installation approval and a fresh target-ref check.
-- Runner must execute this file and its history insert in one transaction as postgres.
-- No embedded transaction control: an assertion failure must roll everything back.

DO $$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M001 requires postgres as migration creator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fuelshift_rpc_owner')
     OR pg_catalog.to_regclass('public.profiles') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'private')
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
                WHERE n.nspname='public' AND t.typname='role') THEN
    RAISE EXCEPTION 'M001 target objects already exist; manual review required';
  END IF;
END $$;

CREATE ROLE fuelshift_rpc_owner NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE TYPE public.role AS ENUM ('ATTENDANT','MANAGER');
CREATE SCHEMA private AUTHORIZATION postgres;

-- Existing Supabase defaults are broad. Restrict defaults of the asserted creator.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  full_name text NOT NULL CHECK (full_name = pg_catalog.btrim(full_name) AND pg_catalog.char_length(full_name) BETWEEN 1 AND 100),
  role public.role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;

-- No direct application writes. Explicit grants are narrower than platform defaults.
REVOKE ALL ON public.profiles FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TYPE public.role FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON TYPE public.role TO authenticated, fuelshift_rpc_owner;
GRANT SELECT ON public.profiles TO authenticated, fuelshift_rpc_owner;
GRANT USAGE ON SCHEMA private TO authenticated, fuelshift_rpc_owner;

-- Temporary installation privileges for ownership transfer; all removed below.
GRANT fuelshift_rpc_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public, private TO fuelshift_rpc_owner;

CREATE POLICY profiles_owner_read ON public.profiles
  FOR SELECT TO fuelshift_rpc_owner USING (true);

CREATE FUNCTION private.active_role() RETURNS public.role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.role FROM public.profiles AS p
  WHERE p.id = (
  COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
  )::pg_catalog.uuid
) AND p.is_active = true
$$;
REVOKE ALL ON FUNCTION private.active_role() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.active_role() TO authenticated;

CREATE POLICY profiles_authenticated_read ON public.profiles
  FOR SELECT TO authenticated
  USING (private.active_role() IS NOT NULL
         AND (id = (
  COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
  )::pg_catalog.uuid
) OR private.active_role() = 'MANAGER'::public.role));

-- Administrative updates may change name/active state, never identity/role/time.
-- There is no DELETE grant or provisioning endpoint in M001.
CREATE FUNCTION private.guard_profile_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'profile deletion is prohibited';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'profile identity and role are immutable';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.guard_profile_mutation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_profile_mutation
  BEFORE UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.guard_profile_mutation();

CREATE FUNCTION public.get_my_profile() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF (
  COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
  )::pg_catalog.uuid
) IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'UNAUTHENTICATED', 'message', 'Authentication required');
  END IF;
  SELECT * INTO v_profile FROM public.profiles
    WHERE id = (
  COALESCE(
    NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
    NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb ->> 'sub'
  )::pg_catalog.uuid
) AND is_active = true;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Access denied');
  END IF;
  RETURN pg_catalog.jsonb_build_object('ok', true, 'data',
    pg_catalog.jsonb_build_object('id', v_profile.id, 'full_name', v_profile.full_name,
      'role', v_profile.role, 'is_active', v_profile.is_active));
END
$$;
REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated;

-- Finish grants/trigger creation as creator before giving up function ownership.
-- SET TRUE permits transfer; INHERIT FALSE does not confer EXECUTE/grant rights.
ALTER FUNCTION private.active_role() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION private.guard_profile_mutation() OWNER TO fuelshift_rpc_owner;
ALTER FUNCTION public.get_my_profile() OWNER TO fuelshift_rpc_owner;
REVOKE CREATE ON SCHEMA public, private FROM fuelshift_rpc_owner;
REVOKE fuelshift_rpc_owner FROM postgres GRANTED BY postgres;

-- Option A: exactly the automatic platform grant may survive; no app/gateway
-- membership and no temporary self-grant. ADMIN remains a trusted-admin power.
DO $$
BEGIN
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_auth_members m
      JOIN pg_catalog.pg_roles r ON r.oid=m.roleid
      WHERE r.rolname='fuelshift_rpc_owner') <> 1
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_auth_members m
       JOIN pg_catalog.pg_roles r ON r.oid=m.roleid
       JOIN pg_catalog.pg_roles member_role ON member_role.oid=m.member
       JOIN pg_catalog.pg_roles grantor_role ON grantor_role.oid=m.grantor
       WHERE r.rolname='fuelshift_rpc_owner'
         AND member_role.rolname='postgres'
         AND grantor_role.rolname='supabase_admin'
         AND m.admin_option IS TRUE
         AND m.set_option IS FALSE
         AND m.inherit_option IS FALSE
     ) THEN
    RAISE EXCEPTION 'M001 owner membership assertion failed';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_roles r
       WHERE r.rolname='fuelshift_rpc_owner'
         AND NOT r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolbypassrls
         AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
         AND NOT r.rolreplication
     )
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m
                JOIN pg_catalog.pg_roles r ON r.oid=m.member
                WHERE r.rolname='fuelshift_rpc_owner')
     OR pg_catalog.has_schema_privilege('fuelshift_rpc_owner','public','CREATE')
     OR pg_catalog.has_schema_privilege('fuelshift_rpc_owner','private','CREATE') THEN
    RAISE EXCEPTION 'M001 owner isolation assertion failed';
  END IF;
END $$;
