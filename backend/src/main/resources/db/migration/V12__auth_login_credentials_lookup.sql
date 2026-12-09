-- EPIC-08 / Auth: Lookup seguro de credenciais de login para autenticação por e-mail/senha.
-- Preserva RLS na tabela users (que exige app.tenant_id) usando SECURITY DEFINER com retorno mínimo necessário.

CREATE OR REPLACE FUNCTION app.resolve_login_credentials(raw_email text)
RETURNS TABLE (
  tenant_id uuid,
  user_id uuid,
  email text,
  display_name text,
  password_hash text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $function$
  SELECT
    u.tenant_id,
    u.id AS user_id,
    u.email::text,
    u.display_name::text,
    u.password_hash::text
  FROM public.users u
  JOIN public.tenants t
    ON t.id = u.tenant_id
  WHERE raw_email IS NOT NULL
    AND btrim(raw_email) <> ''
    AND u.email = lower(btrim(raw_email))
    AND u.is_active = true
    AND u.deleted_at IS NULL
    AND t.status = 'ACTIVE'
    AND t.deleted_at IS NULL
  ORDER BY u.created_at ASC, u.id ASC
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION app.resolve_login_credentials(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_login_credentials(text) TO clarity_app;
