# ADR-009: Administração IAM, Multiempresa, Anti-Escalonamento, Anti-Lockout e Ciclo de Vida de Sessões (`EPIC-09`)

- **Status:** ACCEPTED (Especificação SDD fechada para `EPIC-09` — `CLZ-026`, `CLZ-027`, `CLZ-028`, auditada diretamente contra `V1__init.sql`, `V2`, `V4`, `V8`, `V9` e `V12`)
- **Data:** 2026-12-16
- **Aplica-se a:** `iam`, `shared`, `frontend`
- **Tasks Relacionadas:** `CLZ-026`, `CLZ-027`, `CLZ-028`

---

## 1. Contexto e Auditoria Direta do Schema Real (`V1`–`V12`)

A inspeção direta das migrations Flyway existentes (`V1__init.sql`, `V2__identity_bootstrap_and_branch_rls.sql`, `V4__identity_branch_directory.sql`, `V8__user_sessions_and_auth_hardening.sql`, `V9__harden_user_sessions_privileges.sql` e `V12__auth_login_credentials_lookup.sql`) revelou **zero necessidade de tabelas paralelas** — todas as 10 entidades IAM já existem no PostgreSQL (`tenants`, `companies`, `branches`, `users`, `auth_identities`, `roles`, `permissions`, `role_permissions`, `memberships` e `user_sessions`), porém com **6 lacunas críticas de RLS, privilégios e integridade** que precisam ser endurecidas em **`V13__iam_administration_controls.sql`** antes de abrir os endpoints administrativos:

1. **`auth_identities` sem sincronismo automático (`V2:172` + `V8:113`):**
   - `V2` executou `REVOKE ALL ON auth_identities FROM PUBLIC, clarity_app`, e `app.resolve_identity_access` (`V4`/`V8`) exige uma linha ativa em `auth_identities (provider = 'sites-siwc', email, is_active)` para resolver `/api/v1/me`.
   - Sem sincronismo automático, um usuário criado em `users` conseguiria fazer login (`V12 resolve_login_credentials` lê `users`), mas falharia com `403 IDENTITY_NOT_AUTHORIZED` em `GET /api/v1/me`; e alterações de `email` ou `is_active` em `users` deixariam `auth_identities` dessincronizada.
   - **Solução em `V13`:** trigger `SECURITY DEFINER` `users_sync_auth_identity` (`AFTER INSERT OR UPDATE OF email, is_active, deleted_at ON users`) mantendo `auth_identities` (`provider = 'sites-siwc'`) sempre sincronizada **sem** conceder nenhum privilégio direto a `clarity_app` sobre `auth_identities`.
2. **`user_sessions` RLS bloqueia gestão administrativa de sessões (`V8:34-42` + `V9:7-8`):**
   - `user_sessions_isolation` atualmente restringe `SELECT`/`UPDATE` a `user_id = app.current_user_id()`, impedindo administradores de listar/revogar sessões de terceiros (`GET /iam/sessions`, `POST /iam/sessions/{id}/revoke`) ou revogar sessões ao resetar senha / desativar usuário.
   - **Solução em `V13`:** separar políticas (`SELECT`, `INSERT`, `UPDATE`) permitindo `INSERT` apenas para `user_id = app.current_user_id()` (admin jamais cria sessão em nome de terceiro), e permitindo `SELECT` e `UPDATE (revoked_at)` (privilégio já restrito à coluna `revoked_at` por `V9`) para o próprio usuário **ou** administrador `TENANT`-wide comprovado via função `app.current_user_has_tenant_permission('users.manage')`, mais trigger impedindo desrevogar sessão (`OLD.revoked_at IS NOT NULL`).
3. **`users` RLS superpermissiva para `TENANT`-wide sem `users.manage` e sem guarda de automutação (`V1:904-925`):**
   - `V1` permitia `WITH CHECK (id = app.current_user_id() OR app.has_tenant_wide_access())`, o que (a) permitiria no SQL um usuário `TENANT`-wide `VIEWER`/`AUDITOR` sem `users.manage` mutar `users`, e (b) permitia ao próprio usuário alterar `is_active`, `email` ou `deleted_at`.
   - **Solução em `V13`:** exigir `app.has_tenant_wide_access() AND app.current_user_has_tenant_permission('users.manage')` em `users_insert` e em `users_update` sobre terceiros; adicionar trigger `users_self_mutation_guard` bloqueando autodesativação (mesmo por admin) e restringindo automutação de não-admin apenas a `password_hash`, `display_name`, `locale`, `explanation_level` e `last_login_at`; remover `AND m.is_active` de `users_select` para que admins de empresa continuem enxergando usuários cuja membership na empresa foi desativada.
4. **`branches` RLS permite escrita a usuário de escopo `BRANCH` (`V2:44-53`):**
   - `branch_isolation` usa `app.can_access_record(company_id, id)` também em `WITH CHECK`, permitindo teoricamente `UPDATE` na própria filial por membro `BRANCH`.
   - **Solução em `V13`:** separar `branches` em `SELECT` (`app.can_access_record(company_id, id)`) e `INSERT`/`UPDATE` (`app.can_access_company(company_id)`).
5. **Ausência de guarda anti-lockout em banco (`users`, `memberships`, `companies`) e `DELETE` físico herdado de `V1`:**
   - `V1` concedeu `DELETE` a `clarity_app` em `tenants`, `companies`, `branches`, `users`, `memberships`, `roles`, `permissions` e `role_permissions`.
   - **Solução em `V13`:** `REVOKE DELETE` explícito nessas tabelas (soft-delete via `deleted_at`/`status = 'ARCHIVED'` ou `is_active = false`), trigger anti-lockout em `users` e `memberships` garantindo que sempre reste ao menos 1 usuário ativo com membership `TENANT` ativa possuindo `users.manage` (`409 LAST_ADMIN_PROTECTED`), e trigger impedindo arquivar/desativar a última empresa `ACTIVE` do tenant (`409 LAST_ACTIVE_COMPANY_PROTECTED`).
6. **Rastreamento de `currentSessionId` e `allowWithoutBranch` em `ClarezaAuthenticationFilter`:**
   - `ClarezaAuthenticationFilter` hoje lê apenas `email` de `app.resolve_session_token(?)`, descartando `session_id`. Em `CLZ-027`, deve ler `session_id` e gravá-lo em atributo de request (`ClarezaAuthenticationFilter.CURRENT_SESSION_ID_ATTR = "clareza.sessionId"`, nullable quando autenticado por fallback de teste), viabilizando `isCurrent` em `GET /me/sessions`, preservação da sessão atual em `POST /me/password` e limpeza do cookie ao revogar a própria sessão em `POST /me/sessions/{id}/revoke`.
   - **Usuários `BRANCH` sem filial selecionada (`allowWithoutBranch`):** Em `CLZ-027`, estender explicitamente `allowWithoutBranch` em `ClarezaAuthenticationFilter` para incluir `/api/v1/me/password`, `/api/v1/me/sessions` e `/api/v1/me/sessions/{id}/revoke` (assim como `/api/v1/me` e `/api/v1/auth/logout`), garantindo que usuários de escopo `BRANCH` com 2+ filiais consigam realizar autoatendimento de senha/sessões sem precisar enviar `X-Clareza-Branch-Id` (com teste de integração dedicado).

---

## 2. Decisões Arquiteturais e Travas de Segurança Inegociáveis

### 2.1. Matriz de Permissões RBAC (*Fail-Closed*) e Escopo Organizacional
Estender `RolePermissionsCatalog` (`ALL_PERMISSIONS` e `ROLE_MAP` para `OWNER` e `ADMIN`, preservando fallback *fail-closed* `Set.of()` e sem nunca escalonar `*.view`/`*.read` para `*.manage`) e `AuthenticatedTenantContext.PERMISSION_EQUIVALENTS` com `users.manage`, `permissions.manage` e `companies.manage`:

| Recurso / Operação | Permissão Obrigatória | Escopo Mínimo Exigido | Bloqueio para `BRANCH` |
|---|---|---|---|
| `GET /api/v1/iam/companies` | `company.read` ou `users.manage` | Qualquer autenticado (filtrado por RLS) | Vê apenas empresa(s) de sua filial |
| `POST /api/v1/iam/companies`, `PATCH /api/v1/iam/companies/{id}` | `users.manage` ou `companies.manage` | **`tenantWideAccess = true`** (Java + RLS) | `403 FORBIDDEN` |
| `GET /api/v1/iam/branches` | `branch.read` ou `users.manage` | Qualquer autenticado (filtrado por RLS) | Vê apenas sua(s) filial(is) |
| `POST /api/v1/iam/branches`, `PATCH /api/v1/iam/branches/{id}` | `users.manage` ou `companies.manage` | `requireCompanyScope()` (`TENANT` ou `COMPANY` da empresa alvo) | `403 FORBIDDEN` |
| `GET /api/v1/iam/roles` | `users.manage` ou `permissions.manage` | `requireCompanyScope()` | `403 FORBIDDEN` |
| `GET /api/v1/iam/users` | `users.manage` | `requireCompanyScope()` (`TENANT` vê tenant inteiro; `COMPANY` vê usuários com membership nas suas `allowedCompanyIds`) | `403 FORBIDDEN` |
| `POST/PATCH /api/v1/iam/users`, `POST /api/v1/iam/users/{id}/reset-password` | `users.manage` | **`tenantWideAccess = true`** (identidade é recurso de nível tenant; evita tomada/DoS cross-company de usuários compartilhados) | `403 FORBIDDEN` |
| `GET/POST/PATCH /api/v1/iam/memberships` | `users.manage` | `requireCompanyScope()` (`TENANT` gerencia `TENANT`/`COMPANY`/`BRANCH`; `COMPANY` gerencia **apenas** `COMPANY`/`BRANCH` dentro de `allowedCompanyIds`) | `403 FORBIDDEN` |
| `GET /api/v1/iam/sessions`, `POST /api/v1/iam/sessions/{id}/revoke` | `users.manage` | **`tenantWideAccess = true`** (Java + RLS `user_sessions`) | `403 FORBIDDEN` |
| `POST /api/v1/me/password`, `GET /api/v1/me/sessions`, `POST /api/v1/me/sessions/{id}/revoke` | Sessão autenticada (sem permissão extra) | Próprio usuário (`ctx.userId()`) | Permitido (autoatendimento) |

### 2.2. Travas Anti-Escalonamento de Privilégio (Obrigatórias em Java + RLS)
1. **Escopo de membership:** Operador sem `tenantWideAccess` (`COMPANY`):
   - **NÃO** pode criar/editar membership com `scope = 'TENANT'` (`403 PRIVILEGE_ESCALATION_FORBIDDEN`);
   - **NÃO** pode criar/editar membership cuja `companyId` não pertença a `ctx.allowedCompanyIds()` (`403 TENANT_ISOLATION_VIOLATION`);
   - **NÃO** pode editar/desativar membership existente de escopo `TENANT` ou cujo papel conceda permissões além das suas (`403 PRIVILEGE_ESCALATION_FORBIDDEN`).
2. **Subconjunto estrito de permissões efetivas:** Ao atribuir ou alterar `roleId` em `POST/PATCH /api/v1/iam/memberships`, o serviço calcula `targetEffective = RolePermissionsCatalog.expandEffectivePermissions(roleRawPermissions)` e exige **`ctx.permissions().containsAll(targetEffective)`**. Caso contrário, rejeita com **`403 PRIVILEGE_ESCALATION_FORBIDDEN`**.
3. **Integridade de filial na membership:** Para `scope = 'BRANCH'`, `branchId` deve existir, pertencer à `companyId` informada e estar `ACTIVE` (`deleted_at IS NULL`); para `scope = 'TENANT'`, `companyId` e `branchId` devem ser `null`; para `scope = 'COMPANY'`, `branchId` deve ser `null` (espelhando `V1 memberships_scope_shape`).
4. **Visibilidade RLS obrigatória do `userId` alvo em `POST /api/v1/iam/memberships`:** Como verificações de `FOREIGN KEY` no PostgreSQL ignoram RLS, o serviço DEVE executar validação prévia `SELECT id FROM users WHERE id = ?` sob `clarity_app` + RLS (`users_select`) antes de inserir em `memberships`, retornando **`404 USER_NOT_FOUND`** caso o usuário alvo não seja visível no escopo do operador. Isso impede que um administrador `COMPANY` da Empresa A vincule o UUID de um usuário da Empresa B ou de um administrador `TENANT`.
5. **Validação de fuso horário IANA (`companies`):** Em `POST /api/v1/iam/companies` e `PATCH /api/v1/iam/companies/{id}`, `timezone` (não vazio quando informado) deve ser validado via `ZoneId.of(timezone)` (`422 VALIDATION_ERROR` para fuso inválido).

### 2.3. Proteção Anti-Lockout e Serialização Concorrente (`LAST_ADMIN_PROTECTED`)
- **Advisory lock compartilhado:** Toda mutação que altere status de empresa (`PATCH /iam/companies/{id}`), desative usuário (`PATCH /iam/users/{id}`) ou crie/altere/desative membership (`POST/PATCH /iam/memberships`) DEVE adquirir na mesma transação `RlsTransactionExecutor`:
  ```sql
  SELECT pg_advisory_xact_lock(
    hashtextextended('iam_admin_guard:' || ?, 0)
  )::text
  ```
  (argumento: `ctx.tenantId().toString()`), eliminando condição de corrida TOCTOU em que dois administradores se desativam simultaneamente.
- **Regras bloqueantes (Java + triggers `V13`):**
  1. **Autodesativação proibida:** Um operador **nunca** pode desativar ou arquivar o próprio usuário (`targetUserId.equals(ctx.userId())` com `isActive = false`) $\rightarrow$ **`409 SELF_DEACTIVATION_FORBIDDEN`**.
  2. **Último administrador protegido:** Nenhuma operação em `users` ou `memberships` pode deixar o tenant com **zero** usuários ativos (`is_active = true AND deleted_at IS NULL`) detentores de membership `TENANT` ativa e vigente (`(starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now())`) cujo papel possua `'users.manage'` $\rightarrow$ **`409 LAST_ADMIN_PROTECTED`**.
  3. **Última empresa ativa protegida:** `PATCH /iam/companies/{id}` não pode inativar/arquivar a última empresa com `status = 'ACTIVE'` do tenant $\rightarrow$ **`409 LAST_ACTIVE_COMPANY_PROTECTED`**.

### 2.4. Política de Senhas, Sessões, Idempotência e Auditoria Zero-PII
- **Política de senha para criação/troca/reset (`POST /iam/users`, `POST /iam/users/{id}/reset-password`, `POST /me/password`):**
  - Mínimo `10` caracteres;
  - Máximo **`72` bytes UTF-8** (rejeitando `> 72` bytes com `422 VALIDATION_ERROR` / `PASSWORD_TOO_LONG_BYTES`, evitando truncamento silencioso do BCrypt);
  - Complexidade mínima: ao menos 1 letra maiúscula, 1 letra minúscula e 1 dígito; sem espaço apenas nas extremidades;
  - Armazenamento exclusivo via `BCryptPasswordEncoder` (custo padrão $\ge 10$, hash `$2a$`/`$2b$` de 60 caracteres);
  - **Troca própria (`POST /api/v1/me/password`):** exige `currentPassword` validada em tempo constante via `BCryptPasswordEncoder.matches` (`401 INVALID_CREDENTIALS` se incorreta), exige `newPassword != currentPassword` (`422 PASSWORD_SAME_AS_CURRENT`), atualiza `users.password_hash`, e **revoga todas as demais sessões ativas** do usuário (`WHERE id <> currentSessionId AND revoked_at IS NULL`; se `currentSessionId == null`, revoga todas as sessões ativas). **Ordem obrigatória com `IdempotencyExecutor`:** a verificação de `currentPassword` DEVE ocorrer **dentro** do callback de `idempotencyExecutor.execute(...)` (nunca antes), garantindo que um replay idempotente legítimo após perda de resposta de rede reproduza `200 OK` (`Idempotency-Replayed: true`) em vez de falhar com `401` após a senha já ter sido alterada.
  - **Reset administrativo (`POST /api/v1/iam/users/{id}/reset-password`):** exige `tenantWideAccess` + `users.manage`, proíbe resetar a própria senha por essa rota administrativa (use `/me/password` $\rightarrow$ `409 USE_SELF_PASSWORD_CHANGE`), atualiza `users.password_hash` e **revoga 100% das sessões ativas** do usuário alvo (`revoked_at = now()`).
  - **Desativação de usuário (`PATCH /api/v1/iam/users/{id}` com `isActive = false`):** sincroniza `auth_identities.is_active = false` em todos os providers (via trigger `V13`) e **revoga 100% das sessões ativas** do usuário na mesma transação. Ao reativar (`isActive = true`), limpa `deleted_at = NULL` (`users_deleted_inactive`).
  - **Registro de `last_login_at` no login (`AuthService`):** em `CLZ-027`, atualizar `users.last_login_at = now()` dentro da transação de `AuthService.login(...)` (após `set_config('app.tenant_id', ...)` e `set_config('app.user_id', ...)`, autorizado por `users_update` + `users_mutation_guard`) para manter `IamUserView.lastLoginAt` populado.
- **Zero-PII / Zero-Secrets em JSON, Logs e Auditoria:**
  - **Nunca** retornar `password_hash`, `token_hash` ou `ip_hash` em nenhum DTO/resposta JSON nem em `audit_logs.before_data`/`after_data` nem em logs estruturados (`ADR-008`).
  - Mutações `POST` e `PATCH` exigem `Idempotency-Key` (`^[A-Za-z0-9._:-]{8,128}$`), retornam header `Idempotency-Replayed: true|false` e gravam `AuditTrailService` na mesma transação. Em endpoints de senha, a resposta armazenada em `idempotency_records.response_body` contém apenas metadados não sensíveis (`{ changed: true, revokedSessionsCount }`), e `audit_logs.redacted_fields` registra `ARRAY['password_hash']`.
  - Listagens paginadas aplicam `BoundCursorCodec.decodeCursor` diretamente no `WHERE` SQL via comparação de tupla.

### 2.5. Allowlist Canônica de Operações Idempotentes (`ClarezaMetrics` — `ADR-008 §2.2`)
Para evitar queda para `operation="other"` ou explosão de cardinalidade Prometheus, os **12 nomes canônicos** abaixo DEVEM ser adicionados a `ClarezaMetrics.ALLOWED_IDEMPOTENCY_OPERATIONS` em `CLZ-026` / `CLZ-027` (nunca incluir UUID/ID na tag `operation`):

| Endpoint | Nome Canônico (`operation`) | Task |
|---|---|---|
| `POST /api/v1/iam/companies` | `iam.company.create` | `CLZ-026` |
| `PATCH /api/v1/iam/companies/{id}` | `iam.company.update` | `CLZ-026` |
| `POST /api/v1/iam/branches` | `iam.branch.create` | `CLZ-026` |
| `PATCH /api/v1/iam/branches/{id}` | `iam.branch.update` | `CLZ-026` |
| `POST /api/v1/iam/users` | `iam.user.create` | `CLZ-027` |
| `PATCH /api/v1/iam/users/{id}` | `iam.user.update` | `CLZ-027` |
| `POST /api/v1/iam/users/{id}/reset-password` | `iam.user.reset_password` | `CLZ-027` |
| `POST /api/v1/iam/memberships` | `iam.membership.create` | `CLZ-027` |
| `PATCH /api/v1/iam/memberships/{id}` | `iam.membership.update` | `CLZ-027` |
| `POST /api/v1/iam/sessions/{id}/revoke` | `iam.session.revoke` | `CLZ-027` |
| `POST /api/v1/me/password` | `iam.me.password.change` | `CLZ-027` |
| `POST /api/v1/me/sessions/{id}/revoke` | `iam.me.session.revoke` | `CLZ-027` |

---

## 3. Especificação Exata da Migration `V13__iam_administration_controls.sql`

> [!IMPORTANT]
> DDL fechada para `CLZ-026`/`CLZ-027` em `backend/src/main/resources/db/migration/V13__iam_administration_controls.sql`. Reutiliza 100% as tabelas de `V1`/`V2`/`V8` sem criar tabelas paralelas e sem alterar migrations anteriores (`V1`–`V12`).
>
> **Nota de bootstrap/seed (`V1:836-838`):** Scripts iniciais de carga (`seed.sql`, `phase-zero-seed.sql`, `scripts/seed-demo-user.sql`) pressupõem execução como superuser / role com `BYPASSRLS` (nunca `clarity_app`). Adicionalmente, `scripts/seed-demo-user.sql` DEVE usar `ON CONFLICT (tenant_id, user_id, provider) DO UPDATE` ao inserir em `auth_identities` para não colidir (`SQLSTATE 23505`) com a trigger `users_sync_auth_identity` disparada no `INSERT INTO users`.

```sql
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
```

---

## 4. Quebra de Execução (`CLZ-026`, `CLZ-027`, `CLZ-028`)

1. **`CLZ-026` — Empresas, Filiais, Catálogo de Papéis & `V13` (Backend Java 21 + PostgreSQL):**
   - Implementar `V13__iam_administration_controls.sql`.
   - **Nota obrigatória para `scripts/seed-demo-user.sql` (`CLZ-026` / `infra`):** atualizar o `INSERT INTO auth_identities` para usar `ON CONFLICT (tenant_id, user_id, provider) DO UPDATE` evitando colisão `SQLSTATE 23505` com a trigger `users_sync_auth_identity` disparada no `INSERT INTO users`.
   - Atualizar `RolePermissionsCatalog`, `AuthenticatedTenantContext` (`users.manage`, `permissions.manage`, `companies.manage`, *fail-closed*) e `ClarezaMetrics.ALLOWED_IDEMPOTENCY_OPERATIONS` com os 4 nomes canônicos de `CLZ-026` (§2.5).
   - Implementar `IamOrganizationService` + `IamAdministrationController` (validando `ZoneId.of(timezone)` em empresas):
     - `GET/POST /api/v1/iam/companies`, `PATCH /api/v1/iam/companies/{id}`
     - `GET/POST /api/v1/iam/branches`, `PATCH /api/v1/iam/branches/{id}`
     - `GET /api/v1/iam/roles`
   - Testes Testcontainers (cross-tenant, `BRANCH` $\rightarrow$ `403`, `COMPANY` tentando criar empresa $\rightarrow$ `403`, arquivar última empresa ativa $\rightarrow$ `409 LAST_ACTIVE_COMPANY_PROTECTED`, duplicidade `tax_id`/`code` $\rightarrow$ `409`, `timezone` inválido $\rightarrow$ `422`).
2. **`CLZ-027` — Usuários, Memberships, Troca/Reset de Senha & Sessões (Backend Java 21 + PostgreSQL):**
   - Atualizar `ClarezaAuthenticationFilter` para expor `CURRENT_SESSION_ID_ATTR` a partir de `app.resolve_session_token(?)` e estender `allowWithoutBranch` para `/api/v1/me/password`, `/api/v1/me/sessions` e `/api/v1/me/sessions/{id}/revoke`.
   - Atualizar `AuthService.login(...)` para atualizar `users.last_login_at = now()` sob o contexto da transação de login.
   - Registrar os 8 nomes canônicos de `CLZ-027` em `ClarezaMetrics.ALLOWED_IDEMPOTENCY_OPERATIONS` (§2.5).
   - Implementar `IamUserAndSessionService` + endpoints em `IamAdministrationController` / `MeAccountController` (com validação `currentPassword` **dentro** do callback de `IdempotencyExecutor` em `/me/password`, e `SELECT id FROM users WHERE id = ?` sob RLS antes de inserir em `memberships`):
     - `GET/POST /api/v1/iam/users`, `PATCH /api/v1/iam/users/{id}`, `POST /api/v1/iam/users/{id}/reset-password`
     - `GET/POST /api/v1/iam/memberships`, `PATCH /api/v1/iam/memberships/{id}`
     - `GET /api/v1/iam/sessions`, `POST /api/v1/iam/sessions/{id}/revoke`
     - `POST /api/v1/me/password`, `GET /api/v1/me/sessions`, `POST /api/v1/me/sessions/{id}/revoke`
   - Testes Testcontainers cobrindo: sincronismo automático de `auth_identities` (`sites-siwc` + `password-session` + desativação de todos os providers) + login (`last_login_at`) + `/me` do novo usuário, replay idempotente de `/me/password` (`200` + `Idempotency-Replayed: true`), usuário `BRANCH` com 2+ filiais acessando `/me/password` e `/me/sessions` sem `X-Clareza-Branch-Id`, operador `COMPANY` tentando vincular UUID de usuário fora de sua empresa (`404 USER_NOT_FOUND`), anti-escalonamento de escopo e permissões (`403 PRIVILEGE_ESCALATION_FORBIDDEN`), anti-lockout concorrente (`CountDownLatch`, `409 LAST_ADMIN_PROTECTED`), desativação de usuário comum sem falso positivo, autodesativação (`409 SELF_DEACTIVATION_FORBIDDEN`), política de senha (`<= 72` bytes UTF-8), revogação de sessões em troca/reset/desativação e ausência de `password_hash`/`token_hash`/`ip_hash` em JSON e logs.
3. **`CLZ-028` — Workspace de Administração IAM & Minha Conta (Frontend React 19):**
   - Nova fatia `frontend/src/features/iam-admin/` (abas Empresas/Filiais, Usuários & Memberships, Papéis e Sessões Ativas, condicionais por `users.manage`/`permissions.manage` e escopo `tenantWideAccess`).
   - Painel/Modal "Minha Conta" (troca de senha + listagem/revogação das próprias sessões com badge "Sessão Atual"), respeitando `ADR-007` (*Zero-Trust* no `localStorage`, nunca persistir senha/token em storage, reset de cursores ao trocar filtros/contexto e testes Vitest).

---

## 5. Consequências

- **Positivas:**
  - Reutiliza 100% do schema IAM de `V1`–`V12` sem tabelas paralelas, fechando as lacunas reais de `auth_identities`, `user_sessions`, `users` e `branches` diretamente em PostgreSQL RLS + triggers.
  - Defesa em profundidade contra escalonamento de privilégio, tomada cross-company de usuários compartilhados e lockout concorrente do último administrador.
- **Negativas / Trade-offs:**
  - Gestão direta de identidade (`POST/PATCH /iam/users`, `/reset-password` e `/iam/sessions`) fica restrita a administradores de escopo `TENANT` (`tenantWideAccess = true`), enquanto administradores `COMPANY` gerenciam filiais e `memberships` (`COMPANY`/`BRANCH`) de suas empresas autorizadas — escolha deliberada para eliminar qualquer vetor cross-company sobre contas compartilhadas.
