-- Phase 5 / EPIC-09 (CLZ-026 & CLZ-027): IAM administration RLS hardening,
-- auth_identities synchronization, anti-lockout triggers and least-privilege grants
-- over existing V1/V2/V8/V9 tables (zero parallel tables).

-- 1. Helpers STABLE SECURITY DEFINER para verificar permissão real (TENANT ou COMPANY) do ator autenticado.
--    SECURITY DEFINER evita recursão infinita de RLS quando invocados em políticas da própria tabela
--    `memberships`, mantendo isolamento estrito via `app.current_tenant_id()` e `app.current_user_id()`.
CREATE OR REPLACE FUNCTION app.current_user_has_tenant_permission(required_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $function$
  SELECT COALESCE(app.has_tenant_wide_access(), false)
    AND app.current_tenant_id() IS NOT NULL
    AND app.current_user_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.memberships m
        JOIN public.role_permissions rp
          ON rp.tenant_id = m.tenant_id
         AND rp.role_id = m.role_id
        JOIN public.permissions p
          ON p.tenant_id = rp.tenant_id
         AND p.id = rp.permission_id
       WHERE m.tenant_id = app.current_tenant_id()
         AND m.user_id = app.current_user_id()
         AND m.scope = 'TENANT'::membership_scope
         AND m.is_active = true
         AND (m.starts_at IS NULL OR m.starts_at <= CURRENT_TIMESTAMP)
         AND (m.ends_at IS NULL OR m.ends_at > CURRENT_TIMESTAMP)
         AND p.code = required_permission
    );
$function$;

CREATE OR REPLACE FUNCTION app.current_user_has_company_permission(
  target_company_id uuid,
  required_permission text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $function$
  SELECT target_company_id IS NOT NULL
    AND app.current_tenant_id() IS NOT NULL
    AND app.current_user_id() IS NOT NULL
    AND (
      app.current_user_has_tenant_permission(required_permission)
      OR (
        app.can_access_company(target_company_id)
        AND EXISTS (
          SELECT 1
            FROM public.memberships m
            JOIN public.role_permissions rp
              ON rp.tenant_id = m.tenant_id
             AND rp.role_id = m.role_id
            JOIN public.permissions p
              ON p.tenant_id = rp.tenant_id
             AND p.id = rp.permission_id
           WHERE m.tenant_id = app.current_tenant_id()
             AND m.user_id = app.current_user_id()
             AND m.scope = 'COMPANY'::membership_scope
             AND m.company_id = target_company_id
             AND m.is_active = true
             AND (m.starts_at IS NULL OR m.starts_at <= CURRENT_TIMESTAMP)
             AND (m.ends_at IS NULL OR m.ends_at > CURRENT_TIMESTAMP)
             AND p.code = required_permission
        )
      )
    );
$function$;

-- 2. Sincronismo automático users -> auth_identities (SECURITY DEFINER; clarity_app permanece sem privilégio em auth_identities)
CREATE OR REPLACE FUNCTION app.sync_user_auth_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $function$
DECLARE
  effective_active boolean := (NEW.is_active AND NEW.deleted_at IS NULL);
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.auth_identities (
      tenant_id, user_id, provider, subject, email, is_active
    ) VALUES (
      NEW.tenant_id, NEW.id, 'sites-siwc', NEW.email, NEW.email, effective_active
    )
    ON CONFLICT (tenant_id, user_id, provider) DO UPDATE
      SET subject = EXCLUDED.subject,
          email = EXCLUDED.email,
          is_active = EXCLUDED.is_active,
          updated_at = clock_timestamp();
    RETURN NEW;
  END IF;

  UPDATE public.auth_identities
     SET subject = NEW.email,
         email = NEW.email,
         is_active = effective_active,
         updated_at = clock_timestamp()
   WHERE tenant_id = NEW.tenant_id
     AND user_id = NEW.id
     AND provider = 'sites-siwc';

  IF NOT FOUND THEN
    INSERT INTO public.auth_identities (
      tenant_id, user_id, provider, subject, email, is_active
    ) VALUES (
      NEW.tenant_id, NEW.id, 'sites-siwc', NEW.email, NEW.email, effective_active
    )
    ON CONFLICT (tenant_id, user_id, provider) DO UPDATE
      SET subject = EXCLUDED.subject,
          email = EXCLUDED.email,
          is_active = EXCLUDED.is_active,
          updated_at = clock_timestamp();
  END IF;

  -- Sincroniza também o provider 'password-session' caso exista para o usuário
  UPDATE public.auth_identities
     SET subject = NEW.email,
         email = NEW.email,
         is_active = effective_active,
         updated_at = clock_timestamp()
   WHERE tenant_id = NEW.tenant_id
     AND user_id = NEW.id
     AND provider = 'password-session';

  -- Ao desativar/arquivar o usuário, desativa TODOS os providers vinculados (ex.: OIDC/JWT)
  IF NOT effective_active THEN
    UPDATE public.auth_identities
       SET is_active = false,
           updated_at = clock_timestamp()
     WHERE tenant_id = NEW.tenant_id
       AND user_id = NEW.id
       AND is_active = true;
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER users_sync_auth_identity
  AFTER INSERT OR UPDATE OF email, is_active, deleted_at ON users
  FOR EACH ROW EXECUTE FUNCTION app.sync_user_auth_identity();

-- 3. Guarda de automutação e anti-lockout em users (SECURITY DEFINER + search_path fixo)
CREATE OR REPLACE FUNCTION app.guard_user_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $function$
DECLARE
  is_self boolean := COALESCE(OLD.id = app.current_user_id(), false);
  is_tenant_user_admin boolean := COALESCE(app.current_user_has_tenant_permission('users.manage'), false);
  was_active_tenant_admin boolean := false;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'user identity and tenant ownership are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- Bloqueia autodesativação ou soft-delete do próprio usuário (mesmo por admin)
  IF is_self AND (NOT NEW.is_active OR NEW.deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'user cannot deactivate or archive itself'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- Usuário comum alterando o próprio registro não pode alterar e-mail, is_active ou deleted_at
  IF is_self AND NOT is_tenant_user_admin THEN
    IF NEW.email IS DISTINCT FROM OLD.email
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'self-service user update cannot alter email or activation status'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  -- Anti-lockout: só exige outro admin TENANT ativo quando o usuário alvo ERA efetivamente admin TENANT ativo com users.manage
  IF (OLD.is_active AND OLD.deleted_at IS NULL)
     AND (NOT NEW.is_active OR NEW.deleted_at IS NOT NULL) THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.memberships m
        JOIN public.role_permissions rp
          ON rp.tenant_id = m.tenant_id
         AND rp.role_id = m.role_id
        JOIN public.permissions p
          ON p.tenant_id = rp.tenant_id
         AND p.id = rp.permission_id
       WHERE m.tenant_id = OLD.tenant_id
         AND m.user_id = OLD.id
         AND m.scope = 'TENANT'::membership_scope
         AND m.is_active = true
         AND (m.starts_at IS NULL OR m.starts_at <= CURRENT_TIMESTAMP)
         AND (m.ends_at IS NULL OR m.ends_at > CURRENT_TIMESTAMP)
         AND p.code = 'users.manage'
    ) INTO was_active_tenant_admin;

    IF was_active_tenant_admin AND NOT EXISTS (
      SELECT 1
        FROM public.users other_u
        JOIN public.memberships m
          ON m.tenant_id = other_u.tenant_id
         AND m.user_id = other_u.id
        JOIN public.role_permissions rp
          ON rp.tenant_id = m.tenant_id
         AND rp.role_id = m.role_id
        JOIN public.permissions p
          ON p.tenant_id = rp.tenant_id
         AND p.id = rp.permission_id
       WHERE other_u.tenant_id = OLD.tenant_id
         AND other_u.id <> OLD.id
         AND other_u.is_active = true
         AND other_u.deleted_at IS NULL
         AND m.scope = 'TENANT'::membership_scope
         AND m.is_active = true
         AND (m.starts_at IS NULL OR m.starts_at <= CURRENT_TIMESTAMP)
         AND (m.ends_at IS NULL OR m.ends_at > CURRENT_TIMESTAMP)
         AND p.code = 'users.manage'
    ) THEN
      RAISE EXCEPTION 'cannot deactivate last active tenant user administrator'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER users_mutation_guard
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION app.guard_user_mutation();

-- 4. Guarda anti-lockout em memberships (SECURITY DEFINER + search_path fixo; protege último admin TENANT com users.manage)
CREATE OR REPLACE FUNCTION app.guard_membership_anti_lockout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $function$
DECLARE
  was_active_tenant_admin boolean := false;
  still_active_tenant_admin boolean := false;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'membership identity, tenant and user are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF OLD.scope = 'TENANT'::membership_scope
     AND OLD.is_active = true
     AND (OLD.starts_at IS NULL OR OLD.starts_at <= CURRENT_TIMESTAMP)
     AND (OLD.ends_at IS NULL OR OLD.ends_at > CURRENT_TIMESTAMP) THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.role_permissions rp
        JOIN public.permissions p
          ON p.tenant_id = rp.tenant_id
         AND p.id = rp.permission_id
       WHERE rp.tenant_id = OLD.tenant_id
         AND rp.role_id = OLD.role_id
         AND p.code = 'users.manage'
    ) INTO was_active_tenant_admin;
  END IF;

  IF NOT was_active_tenant_admin THEN
    RETURN NEW;
  END IF;

  IF NEW.scope = 'TENANT'::membership_scope
     AND NEW.is_active = true
     AND (NEW.starts_at IS NULL OR NEW.starts_at <= CURRENT_TIMESTAMP)
     AND (NEW.ends_at IS NULL OR NEW.ends_at > CURRENT_TIMESTAMP) THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.role_permissions rp
        JOIN public.permissions p
          ON p.tenant_id = rp.tenant_id
         AND p.id = rp.permission_id
       WHERE rp.tenant_id = NEW.tenant_id
         AND rp.role_id = NEW.role_id
         AND p.code = 'users.manage'
    ) INTO still_active_tenant_admin;
  END IF;

  IF still_active_tenant_admin THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.memberships m
      JOIN public.users u
        ON u.tenant_id = m.tenant_id
       AND u.id = m.user_id
      JOIN public.role_permissions rp
        ON rp.tenant_id = m.tenant_id
       AND rp.role_id = m.role_id
      JOIN public.permissions p
        ON p.tenant_id = rp.tenant_id
       AND p.id = rp.permission_id
     WHERE m.tenant_id = OLD.tenant_id
       AND m.id <> OLD.id
       AND u.is_active = true
       AND u.deleted_at IS NULL
       AND m.scope = 'TENANT'::membership_scope
       AND m.is_active = true
       AND (m.starts_at IS NULL OR m.starts_at <= CURRENT_TIMESTAMP)
       AND (m.ends_at IS NULL OR m.ends_at > CURRENT_TIMESTAMP)
       AND p.code = 'users.manage'
  ) THEN
    RAISE EXCEPTION 'cannot revoke last active tenant user administrator membership'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER memberships_anti_lockout_guard
  BEFORE UPDATE ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.guard_membership_anti_lockout();

-- 5. Guarda anti-lockout de última empresa ativa do tenant (SECURITY DEFINER + search_path fixo)
CREATE OR REPLACE FUNCTION app.guard_last_active_company()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $function$
BEGIN
  IF OLD.status = 'ACTIVE'::company_status
     AND NEW.status IS DISTINCT FROM 'ACTIVE'::company_status THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.companies c
       WHERE c.tenant_id = OLD.tenant_id
         AND c.id <> OLD.id
         AND c.status = 'ACTIVE'::company_status
         AND c.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'cannot deactivate or archive the last active company in tenant'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER companies_last_active_guard
  BEFORE UPDATE OF status, deleted_at ON companies
  FOR EACH ROW EXECUTE FUNCTION app.guard_last_active_company();

-- 6. Guarda append-only de revogação em user_sessions (impede desrevogar sessão; search_path fixo)
CREATE OR REPLACE FUNCTION app.guard_user_session_revocation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, app
AS $function$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'revoked user sessions are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'user session update must set revoked_at'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER user_sessions_revocation_guard
  BEFORE UPDATE ON user_sessions
  FOR EACH ROW EXECUTE FUNCTION app.guard_user_session_revocation();

-- 7. Refinamento das políticas RLS (companies, branches, memberships, users, user_sessions)
DROP POLICY companies_isolation ON companies;
CREATE POLICY companies_select ON companies FOR SELECT TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id() AND (
      app.can_access_company(id)
      OR EXISTS (
        SELECT 1
          FROM public.branches b
         WHERE b.tenant_id = companies.tenant_id
           AND b.company_id = companies.id
           AND app.can_access_branch(b.id)
      )
    )
  );
CREATE POLICY companies_insert ON companies FOR INSERT TO PUBLIC
  WITH CHECK (
    tenant_id = app.current_tenant_id() AND (
      app.current_user_has_tenant_permission('users.manage')
      OR app.current_user_has_tenant_permission('companies.manage')
    )
  );
CREATE POLICY companies_update ON companies FOR UPDATE TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id() AND (
      app.current_user_has_tenant_permission('users.manage')
      OR app.current_user_has_tenant_permission('companies.manage')
    )
  )
  WITH CHECK (
    tenant_id = app.current_tenant_id() AND (
      app.current_user_has_tenant_permission('users.manage')
      OR app.current_user_has_tenant_permission('companies.manage')
    )
  );

DROP POLICY branch_isolation ON branches;
CREATE POLICY branches_select ON branches FOR SELECT TO PUBLIC
  USING (tenant_id = app.current_tenant_id() AND app.can_access_record(company_id, id));
CREATE POLICY branches_insert ON branches FOR INSERT TO PUBLIC
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND app.can_access_company(company_id)
    AND (
      app.current_user_has_company_permission(company_id, 'users.manage')
      OR app.current_user_has_company_permission(company_id, 'companies.manage')
    )
  );
CREATE POLICY branches_update ON branches FOR UPDATE TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id()
    AND app.can_access_company(company_id)
    AND (
      app.current_user_has_company_permission(company_id, 'users.manage')
      OR app.current_user_has_company_permission(company_id, 'companies.manage')
    )
  )
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND app.can_access_company(company_id)
    AND (
      app.current_user_has_company_permission(company_id, 'users.manage')
      OR app.current_user_has_company_permission(company_id, 'companies.manage')
    )
  );

DROP POLICY memberships_isolation ON memberships;
CREATE POLICY memberships_select ON memberships FOR SELECT TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id() AND (
      user_id = app.current_user_id()
      OR app.has_tenant_wide_access()
      OR app.can_access_company(company_id)
    )
  );
CREATE POLICY memberships_insert ON memberships FOR INSERT TO PUBLIC
  WITH CHECK (
    tenant_id = app.current_tenant_id() AND (
      app.current_user_has_tenant_permission('users.manage')
      OR (
        scope <> 'TENANT'::membership_scope
        AND company_id IS NOT NULL
        AND app.current_user_has_company_permission(company_id, 'users.manage')
      )
    )
  );
CREATE POLICY memberships_update ON memberships FOR UPDATE TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id() AND (
      app.current_user_has_tenant_permission('users.manage')
      OR (
        scope <> 'TENANT'::membership_scope
        AND company_id IS NOT NULL
        AND app.current_user_has_company_permission(company_id, 'users.manage')
      )
    )
  )
  WITH CHECK (
    tenant_id = app.current_tenant_id() AND (
      app.current_user_has_tenant_permission('users.manage')
      OR (
        scope <> 'TENANT'::membership_scope
        AND company_id IS NOT NULL
        AND app.current_user_has_company_permission(company_id, 'users.manage')
      )
    )
  );

DROP POLICY users_isolation ON users;
CREATE POLICY users_select ON users FOR SELECT TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id() AND (
      id = app.current_user_id()
      OR app.has_tenant_wide_access()
      OR EXISTS (
        SELECT 1
          FROM public.memberships membership
         WHERE membership.tenant_id = users.tenant_id
           AND membership.user_id = users.id
           AND app.can_access_company(membership.company_id)
      )
    )
  );
CREATE POLICY users_insert ON users FOR INSERT TO PUBLIC
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND app.current_user_has_tenant_permission('users.manage')
  );
CREATE POLICY users_update ON users FOR UPDATE TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id() AND (
      id = app.current_user_id()
      OR app.current_user_has_tenant_permission('users.manage')
    )
  )
  WITH CHECK (
    tenant_id = app.current_tenant_id() AND (
      id = app.current_user_id()
      OR app.current_user_has_tenant_permission('users.manage')
    )
  );

DROP POLICY user_sessions_isolation ON user_sessions;
CREATE POLICY user_sessions_select ON user_sessions FOR SELECT TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id() AND (
      user_id = app.current_user_id()
      OR app.current_user_has_tenant_permission('users.manage')
    )
  );
CREATE POLICY user_sessions_insert ON user_sessions FOR INSERT TO PUBLIC
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND user_id = app.current_user_id()
  );
CREATE POLICY user_sessions_update ON user_sessions FOR UPDATE TO PUBLIC
  USING (
    tenant_id = app.current_tenant_id() AND (
      user_id = app.current_user_id()
      OR app.current_user_has_tenant_permission('users.manage')
    )
  )
  WITH CHECK (
    tenant_id = app.current_tenant_id() AND (
      user_id = app.current_user_id()
      OR app.current_user_has_tenant_permission('users.manage')
    )
  );

-- 8. Índices de apoio para paginação keyset de CLZ-026 / CLZ-027
CREATE INDEX companies_keyset_idx
  ON companies (tenant_id, legal_name ASC, id ASC);
CREATE INDEX branches_keyset_idx
  ON branches (tenant_id, company_id, code ASC, id ASC);
CREATE INDEX users_keyset_idx
  ON users (tenant_id, display_name ASC, id ASC);
CREATE INDEX memberships_keyset_idx
  ON memberships (tenant_id, created_at DESC, id DESC);
CREATE INDEX user_sessions_tenant_keyset_idx
  ON user_sessions (tenant_id, created_at DESC, id DESC);

-- 9. Privilégios mínimos: revoga DELETE físico nas tabelas mutáveis IAM e qualquer escrita nos catálogos read-only
REVOKE DELETE ON
  companies,
  branches,
  users,
  memberships
FROM clarity_app;
REVOKE INSERT, UPDATE, DELETE ON
  tenants,
  roles,
  permissions,
  role_permissions
FROM clarity_app;
-- Privilégio mínimo: revogar EXECUTE de PUBLIC em todas as funções trigger e helpers RLS; conceder EXECUTE apenas às 2 funções RLS auxiliares.
REVOKE ALL ON FUNCTION app.sync_user_auth_identity() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_user_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_membership_anti_lockout() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_last_active_company() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.guard_user_session_revocation() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.current_user_has_tenant_permission(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_user_has_tenant_permission(text) TO clarity_app;
REVOKE ALL ON FUNCTION app.current_user_has_company_permission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_user_has_company_permission(uuid, text) TO clarity_app;
