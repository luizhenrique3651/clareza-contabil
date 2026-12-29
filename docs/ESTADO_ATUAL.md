# ESTADO ATUAL — Mourão Clareza Contábil e Financeira

**Última atualização:** 2026-12-17 (Rebranding UI `refact/rebrading-ui` APROVADO + `EPIC-09` APROVADA)  
**Repositório Oficial:** `/home/luiz/IdeaProjects/clareza-contabil`  
**Épicos Concluídos:** `EPIC-01` a `EPIC-07`, `EPIC-08` (`CLZ-023`, `CLZ-024`), **`EPIC-09` (`CLZ-026`, `CLZ-027`, `CLZ-028` — `APROVADA`)** e **Rebranding UI (`refact/rebrading-ui` — `APROVADA`)**  
**Única Task Restante:** `CLZ-025` (`EPIC-08` — Cutover Final e Arquivamento Definitivo do Legado; `27/28` tasks concluídas, aguardando validação final humana conforme [`docs/CHECKLIST_CUTOVER_CLZ025.md`](./CHECKLIST_CUTOVER_CLZ025.md))  
**Baseline Atual:** Migrations `V1`–`V13` | **`44/44` Maven/Testcontainers PASS (`0` skipped)** | **`44/44` Vitest PASS (`12` arquivos)** | OpenAPI `v1.2.0` (**`48` paths / `62` operations / `110` schemas, `0` broken refs**)

---

## 1. Adequação Completa da Auditoria Sênior (`FIX-01` a `FIX-07` — Concluída)

Todas as correções apontadas em [`docs/PLANO_CORRECAO_BACKEND_ALINHAMENTO_SQL_PERFORMANCE.md`](./PLANO_CORRECAO_BACKEND_ALINHAMENTO_SQL_PERFORMANCE.md) foram integralmente implementadas e verificadas:

1. **`FIX-01` (`IdempotencyExecutor` & Controllers):**
   - Validação estrita do header `Idempotency-Key` com regex `^[A-Za-z0-9._:-]{8,128}$` (`422 INVALID_IDEMPOTENCY_KEY`).
   - Queries `SELECT`, `DELETE` (para chaves expiradas) e `INSERT` alinhadas 100% com `idempotency_records` de `V3__financial_api_foundation.sql` (`key`, `resource_type`, `resource_id`, `expires_at`).
   - Retorno do header HTTP `Idempotency-Replayed: true|false` em todos os endpoints `POST` (`FinancialCatalogsController`, `FinancialRecordsController`, `BankReconciliationController`).
2. **`FIX-02` (`AuditTrailService`):**
   - Parâmetro `entityId` tipado como `UUID` e `INSERT INTO audit_logs` alinhado 100% com `V1__init.sql` (`entity_id`, `before_data`, `after_data`, `metadata`, `integrity_hash`).
3. **`FIX-03` (`IdentityAccessDirectoryService`, `ClarezaAuthenticationFilter`, `MeController`, `V8`):**
   - Função `app.resolve_session_token(text)` (`SECURITY DEFINER`) adicionada em `V8__user_sessions_and_auth_hardening.sql`.
   - `AccessRow` e `IdentityAccessDirectoryService` alinhados com as 11 colunas reais de `app.resolve_identity_access(text)`.
   - Regra crítica de RLS para escopo `BRANCH` aplicada (`allowedCompanyIds = List.of()` quando o usuário possui apenas vínculo `BRANCH` na empresa ativa, exigindo seleção de filial).
   - Eliminação do duplo round-trip em `GET /api/v1/me` via atributo de request `clareza.identitySummary`.
4. **`FIX-04` (`FinancialCatalogService`):**
   - Alinhado 100% com `counterparties` (`kind::counterparty_kind`), `financial_categories` (`direction::financial_direction`), `cost_centers` e `financial_accounts` (`type::financial_account_type`) de `V5` e `V6`, incluindo tratamento de `DuplicateKeyException` $\rightarrow$ `409 FINANCIAL_CATALOG_CONFLICT`.
5. **`FIX-05` (`FinancialRecordService` & `BankReconciliationService`):**
   - Alinhado 100% com `payables`, `receivables`, `payments`, `payment_reversals`, `receipts` e `receipt_reversals` (`V1`, `V5`, `V6`), respeitando as triggers `payables_projection_guard` e `receivables_projection_guard` (`pg_trigger_depth()`) e `payments_refresh_projection` / `receipts_refresh_projection`.
   - Conciliação bancária (`EPIC-05`) alinhada 100% com `bank_imports`, `bank_transactions`, `bank_reconciliation_groups`, `bank_reconciliation_items` e `bank_reconciliation_reversals` (`V7__bank_reconciliation.sql`).
6. **`FIX-06` (Performance & Paginação Keyset):**
   - Todas as listagens paginadas aplicam o cursor decodificado por `BoundCursorCodec.decodeCursor` diretamente no `WHERE` SQL via comparação de tupla (`(name, id) > (?, ?)`, `(code, id) > (?, ?)`, `(due_date, id) > (?, ?)`, `(occurred_at, id) < (?, ?)`, `(booked_at, id) < (?, ?)`, `(created_at, id) < (?, ?)`, `(reconciled_at, id) < (?, ?)`).
   - Filtro de `status` (incluindo `OVERDUE` em `America/Manaus`) movido para o SQL e `getSummary()` reescrito com agregação SQL nativa (`SUM(...) FILTER (WHERE ...)`).
7. **`FIX-07` (Hardening de Build, `Clock`, Jackson `JsonMapper` & Testes):**
   - Remoção de `spring-boot-starter-data-jpa` / `spring.jpa.*`, adição de `@Bean Clock`, substituição de API depreciada do Jackson por `JsonMapper.builder()` (zero warnings em `-Xlint:deprecation`), `HexagonalArchitectureTest`, `IdempotencyExecutorTest`, `BankStatementParserTest` e `PostgreSqlSchemaAndRlsIntegrationTest` (Testcontainers PostgreSQL 16).

---

## 2. Fechamento de `EPIC-06` (`CLZ-018` + `CLZ-019`) & Pacote de Hardening de Segurança (APROVADO)

`EPIC-06` foi concluída e aprovada integralmente nos gates de revisão adversarial (`revisor`) e qualidade (`qa`: **`28/28` testes Maven/Testcontainers PASS** + **`19/19` Vitest PASS** + `typecheck` + `build`):

1. **Workspaces React 19 (`CLZ-018` e `CLZ-019`):**
   - Workspace Financeiro Completo (`CLZ-018`) integrado às APIs `/api/v1/financial-parties`, `/api/v1/financial-categories`, `/api/v1/cost-centers`, `/api/v1/financial-accounts`, `/api/v1/financial-records`, `/api/v1/financial-summary` e `/api/v1/financial-events`, com *Zero-Trust* no `localStorage`, `AbortController`, resets determinísticos de cursor e honestidade operacional (`ADR-007`).
   - Workspace de Conciliação Bancária (`CLZ-019`) integrado às APIs `/api/v1/bank-accounts`, `/api/v1/bank-statement-imports` (`GET`/`POST`), `/api/v1/bank-transactions` (incluindo `activeReconciliationId` para reversão direta) e `/api/v1/reconciliations` (`GET`, `/match`, `/{id}/undo`).
2. **Leituras Keyset Adicionais de `CLZ-019` (`V7__bank_reconciliation.sql`):**
   - `GET /api/v1/bank-statement-imports` (`bank.read`, keyset `(created_at DESC, id DESC)`, filtro `bankAccountId`).
   - `GET /api/v1/reconciliations` (`reconciliation.read`, keyset `(reconciled_at DESC, id DESC)`, filtros `bankAccountId` e `status` `[ACTIVE, REVERSED, MATCHED, UNDONE]` $\rightarrow$ `422 INVALID_RECONCILIATION_STATUS`).
   - Campo `activeReconciliationId` (`UUID | null`) exposto em `BankTransactionView`.
3. **Hardening de Permissões, Bootstrap RLS e `V9`:**
   - **Isolamento estrito AP vs AR:** `AuthenticatedTenantContext` e `TenantContextHolder` (`requireRecordReadPermission` / `Write` / `Settle` / `Cancel`) isolam estritamente `payables.*` vs `receivables.*` sem escalonamento cruzado de privilégio.
   - **Fail-closed RBAC (`RolePermissionsCatalog`):** `permissionsForRole(...)` e `expandEffectivePermissions(...)` retornam `Set.of()` (`no_permissions`) quando não há papel válido ou permissões concedidas.
   - **`V9__harden_user_sessions_privileges.sql`:** `REVOKE UPDATE, DELETE ON user_sessions FROM clarity_app` antes de conceder apenas `GRANT SELECT, INSERT, UPDATE (revoked_at)`, fechando a brecha de herança do `ALTER DEFAULT PRIVILEGES` de `V1__init.sql`.
   - **`ClarezaSecurityConfig`:** `accessDeniedHandler` padronizado em RFC 9457 (`403 application/problem+json`).
   - **Bootstrap sob `clarity_app`:** consultas de bootstrap de identidade (`IdentityAccessDirectoryService` / `ClarezaAuthenticationFilter`) executam sob `SET LOCAL ROLE clarity_app`.
   - **Testcontainers `1.21.4`:** suíte de integração PostgreSQL 16 estável (`28/28` PASS).
4. **Alinhamento SDD (`specs/`):**
   - [`specs/openapi/clareza-api-v1.yaml`](../specs/openapi/clareza-api-v1.yaml) 100% alinhado aos controllers reais de `EPIC-03` a `EPIC-06` e fechado para `EPIC-07` (`CLZ-020` e `CLZ-022`).
   - [`specs/adr/ADR-004-accounting-engine-double-entry.md`](../specs/adr/ADR-004-accounting-engine-double-entry.md) aprovado pelo `revisor` com a DDL fechada de `V10__accounting_periods_and_controls.sql` e especificação de `CLZ-021`/`CLZ-022`.

---

## 3. Fechamento de `EPIC-07` (`CLZ-020`, `CLZ-021` e `CLZ-022` — APROVADA)

`EPIC-07` foi concluída e aprovada integralmente nos gates de revisão adversarial (`revisor`) e qualidade (`qa`: **`37/37` testes Maven/Testcontainers `V1`–`V11` PASS** + **`28/28` Vitest PASS** + `typecheck` + `build`):

1. **`CLZ-020` (`V10__accounting_periods_and_controls.sql` + Motor de Partidas Dobradas):**
   - Reutilização integral de `journal_entries` e `journal_entry_lines` (`V1`), criação de `accounts` e `accounting_periods`, FKs in-place `account_id`/`cost_center_id`, guards de hierarquia, conta analítica, período fechado (`BEFORE INSERT OR UPDATE OR DELETE`), exceção controlada de estorno com conta/centro de custo inativado, `journal_entries_single_reversal_uq`, `journal_entries_keyset_idx` e `REVOKE DELETE` explícito contra `V1 DEFAULT PRIVILEGES`.
   - `AccountingService` + `AccountingController` (`/api/v1/accounting/{accounts,entries,periods}`), `pg_advisory_xact_lock` compartilhado contra TOCTOU, expansão *fail-closed* `accounting.manage` $\rightarrow$ `accounting.write` + `accounting.periods.manage` em `RolePermissionsCatalog` / `AuthenticatedTenantContext` e guard explícito `requireCompanyScope()` (`403 FORBIDDEN`).
2. **`CLZ-021` (`V11__accounting_posting_rules.sql` + Integração Automática Financeiro/Conciliação $\rightarrow$ Diário):**
   - `accounting_posting_settings` + `accounting_account_id` em `financial_categories` e `financial_accounts`, `GET/PUT /api/v1/accounting/posting-settings`, regimes `CASH` e `ACCRUAL` (*opt-in* seguro), suporte a desconto 100% (`cash_amount = 0.0000` sem violar `journal_entry_lines_one_side_only`), propagação de `cost_center_id`/`cost_center_code`, estorno automático via `reverses_entry_id` (no-op seguro sem lançamento prévio e obrigatório quando existe lançamento `POSTED` mesmo após desligar `auto_posting_enabled`) e `409 JOURNAL_ENTRY_SOURCE_CONFLICT`.
3. **`CLZ-022` (Relatórios Contábeis Derivados em SQL + Frontend React 19):**
   - `GET /api/v1/accounting/reports/trial-balance` (Balancete analítico com `isBalanced` validando abertura/período/fechamento), `GET /api/v1/accounting/reports/general-ledger` (Razão Analítico paginado via `BoundCursorCodec` com `runningBalance` acumulado entre páginas e `422 SYNTHETIC_ACCOUNT_NOT_ALLOWED`) e `GET /api/v1/accounting/reports/dre` (DRE derivada por `dre_group` com `journalEntryIds` para drill-down, `netMarginPercent` `BigDecimal` escala 4 `HALF_UP` e `dataSource` honesto `ACCOUNTING_POSTED | EMPTY_NO_POSTINGS`), todos agregando `status IN ('POSTED', 'REVERSED')`.

---

## 4. Fechamento de `CLZ-023` e `CLZ-024` (`EPIC-08`), Entregas Pós-Gate (`V12` Auth + Docker `ADR-008`) & Único Passo Restante (`CLZ-025`)

`CLZ-023` e `CLZ-024` (Backend + Frontend) foram concluídas e aprovadas integralmente nos gates de revisão adversarial (`revisor`: **0 bloqueantes, 0 importantes**) e qualidade, seguidas pelas entregas de autenticação por senha (`15f460b`) e containerização Docker (`2f4d72d`, `14bdb94`), totalizando em `main` (`14bdb94`): **`41/41` testes Maven/Testcontainers `V1`–`V12` PASS (`0` skipped)** + **`33/33` Vitest PASS** + `typecheck` + `vite build` + OpenAPI **`33` paths / `43` operations / `81` schemas (`0` broken refs)**:

1. **`CLZ-023` (APROVADA — Observabilidade Estruturada sem PII, Métricas Micrometer & Probes Seguras — `ADR-008 §2`):**
   - Logging JSON estruturado (`NDJSON`) sem PII (`logback-spring.xml`, `RequestCorrelationFilter.REQUEST_ID_ATTR`, `MDC` com `requestId`/`tenantId`/`companyId`/`branchId`/`userId` e `httpPath` sanitizado/truncado sem `queryString`, `StatementCreatorUtils` em `WARN`, zero `rejectedValue`/PII em logs).
   - Métricas Micrometer de baixa cardinalidade (`clareza.*` com normalização/allowlist da tag `operation` sem UUIDs + HTTP/HikariCP) e probes separadas `/actuator/health/liveness` + `/readiness` (`PostgreSqlRlsReadinessHealthIndicator` verificando `clarity_app` e `rolbypassrls = false` com timeout curto, sem `Flyway.info()` por probe, `show-details: never` na porta pública e `.hasAuthority("audit.read")` em `/actuator/metrics/**` e `/prometheus`).
2. **`CLZ-024` (APROVADA — Hardening HTTP/CORS/Rate Limit em 2 Estágios & Suíte Final de Segurança/Concorrência — `ADR-008 §3`):**
   - Cabeçalhos HTTP (`CSP`, `HSTS` via `AnyRequestMatcher.INSTANCE`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store`), CORS estrito (`.cors(Customizer.withDefaults())`), `SecurityConfigurationGuard` (*fail-fast* em `prod`/`production`/`staging` e bloqueio de `CORS *` com `allow-credentials=true`), rate limiting em 2 estágios (`PreAuthIpRateLimitFilter` + `AuthenticatedTenantRateLimitFilter` via `server.forward-headers-strategy=native` e cap `maxEntries` LRU/*fail-closed* $\rightarrow$ `429 RATE_LIMIT_EXCEEDED` RFC 9457 + `Retry-After`) e suíte `SecurityAndMultiTenantHardeningIntegrationTest`.
   - Frontend React 19 preparado para `429 RATE_LIMIT_EXCEEDED` (`Retry-After`), `ApplicationErrorBoundary` seguro, CSP estrita e consistência operacional.
3. **Autenticação Real por Senha & Sessão Persistida (`15f460b` — `V12` + OpenAPI + React `LoginPage`):**
   - Migration `V12__auth_login_credentials_lookup.sql` (consulta segura de credenciais `SECURITY DEFINER`), `AuthController` + `AuthService` (`POST /api/v1/auth/login` com BCrypt em tempo constante + cookie `HttpOnly` em `user_sessions` `V8`/`V9` sob `PreAuthIpRateLimitFilter`; `POST /api/v1/auth/logout` revogando `revoked_at = now()` sob `clarity_app` + RLS e limpando cookie `Max-Age=0`).
   - Contrato OpenAPI [`specs/openapi/clareza-api-v1.yaml`](../specs/openapi/clareza-api-v1.yaml) atualizado (`33` paths, `43` operations, `81` schemas, `0` `$ref` quebradas) e Frontend React 19 com `LoginPage.tsx`, `auth-api.ts` e botão Sair no shell (`41/41` Maven/Testcontainers + `33/33` Vitest PASS).
4. **Containerização Docker Endurecida (`ADR-008`) & Stack Local/Demo (`2f4d72d`, `14bdb94`):**
   - `backend/Dockerfile`, `frontend/Dockerfile` e `frontend/nginx.conf` (CSP estrita, proxy `/api/` e headers de segurança).
   - `docker-compose.yml` (produção *fail-fast* sem fallback inseguro), `docker-compose.dev.yml` (desenvolvimento com suporte a `--profile demo`), `docker-compose.demo.yml` (stack demo autocontida zero-`.env`), `.env.example`, `scripts/seed-local.sh`, `scripts/seed-demo-user.sql` e [`README.md`](../README.md) atualizado.
5. **`CLZ-025` (ÚNICA TASK RESTANTE — aguarda validação final humana):**
   - Executar o runbook de Go/No-Go, janela de cutover (`V8`–`V13`) e descomissionamento controlado de `legacy/` (incluindo symlink `_legacy_reference`) descrito em [`docs/CHECKLIST_CUTOVER_CLZ025.md`](./CHECKLIST_CUTOVER_CLZ025.md) e [`ADR-008 §4`](../specs/adr/ADR-008-observability-hardening-and-cutover.md).

---

## 5. Fechamento de `EPIC-09` (`CLZ-026`, `CLZ-027` e `CLZ-028` — APROVADA)

`EPIC-09` (Gestão IAM, Multiempresa, Usuários, Papéis, Memberships & Ciclo de Vida de Sessões, regida por [`ADR-009`](../specs/adr/ADR-009-iam-administration-and-session-lifecycle.md)) foi concluída e **100% aprovada** nos gates de revisão adversarial (`revisor`) e qualidade (`qa`), elevando o repositório para **migrations `V1`–`V13`**, **`44/44` testes Maven/Testcontainers PASS (`0` skipped)**, **`37/37` testes Vitest PASS** (`typecheck` + `vite build` OK) e contrato OpenAPI `v1.2.0` com **`48` paths / `62` operations / `110` schemas (`0` broken refs)**:

1. **`CLZ-026` (APROVADA — `V13__iam_administration_controls.sql`, Empresas, Filiais & Catálogo de Papéis):**
   - Reutilização integral das tabelas IAM de `V1`/`V2`/`V8` (zero tabelas paralelas) endurecidas em `V13__iam_administration_controls.sql`: helpers `SECURITY DEFINER` (`app.current_user_has_tenant_permission`, `app.current_user_has_company_permission`) sem recursão RLS, trigger `users_sync_auth_identity` sincronizando `auth_identities` (`sites-siwc` + `password-session` + desativação de todos os providers), triggers anti-lockout `SECURITY DEFINER` (`users_mutation_guard`, `memberships_anti_lockout_guard`, `companies_last_active_guard`), `user_sessions_revocation_guard`, split de RLS em `companies`/`branches`/`memberships`/`users`/`user_sessions`, `REVOKE DELETE` físico em tabelas IAM mutáveis e `REVOKE INSERT, UPDATE, DELETE` em `tenants`/`roles`/`permissions`/`role_permissions`.
   - `GET/POST /api/v1/iam/companies`, `PATCH /api/v1/iam/companies/{id}` (validação `ZoneId.of`, guarda `409 LAST_ACTIVE_COMPANY_PROTECTED`), `GET/POST /api/v1/iam/branches`, `PATCH /api/v1/iam/branches/{id}` e `GET /api/v1/iam/roles` (com `RolePermissionsCatalog` *fail-closed* expandindo `users.manage`, `permissions.manage`, `companies.manage` e 12 operações canônicas registradas em `ClarezaMetrics.ALLOWED_IDEMPOTENCY_OPERATIONS`), além de `ON CONFLICT DO UPDATE` em `scripts/seed-demo-user.sql`.
2. **`CLZ-027` (APROVADA — Usuários, Memberships, Troca/Reset de Senha & Sessões Ativas):**
   - `GET/POST /api/v1/iam/users`, `PATCH /api/v1/iam/users/{id}`, `POST /api/v1/iam/users/{id}/reset-password`, `GET/POST /api/v1/iam/memberships`, `PATCH /api/v1/iam/memberships/{id}`, `GET /api/v1/iam/sessions`, `POST /api/v1/iam/sessions/{id}/revoke`, `POST /api/v1/me/password`, `GET /api/v1/me/sessions` e `POST /api/v1/me/sessions/{id}/revoke`.
   - `ClarezaAuthenticationFilter` expondo `CURRENT_SESSION_ID_ATTR` e estendendo `allowWithoutBranch` para `/api/v1/me/*`; `AuthService.login(...)` atualizando `users.last_login_at`; travas anti-escalonamento de escopo e permissões (`403 PRIVILEGE_ESCALATION_FORBIDDEN`), visibilidade RLS prévia de `userId` (`404 USER_NOT_FOUND`), anti-lockout concorrente via `pg_advisory_xact_lock` (`409 LAST_ADMIN_PROTECTED`, `409 SELF_DEACTIVATION_FORBIDDEN`), política de senha (`>= 10` chars, `<= 72` bytes UTF-8 BCrypt, verificação de `currentPassword` dentro do callback de `IdempotencyExecutor`) e Zero-PII/Zero-Secrets (`password_hash`/`token_hash`/`ip_hash` jamais expostos).
3. **`CLZ-028` (APROVADA — Workspace de Administração IAM & Painel Minha Conta em React 19):**
   - Fatia `frontend/src/features/iam-admin/` com abas Empresas & Filiais, Usuários & Memberships, Papéis e Sessões Ativas (controladas por permissões e `tenantWideAccess`), mais painel "Minha Conta" (troca de senha e gestão/revogação das próprias sessões com destaque "Sessão Atual"), respeitando `ADR-007` (*Zero-Trust* no `localStorage`) e validado em `37/37` testes Vitest.

---

## 6. Rebranding UI (`refact/rebrading-ui` — APROVADO)

O **Rebranding UI** em `frontend/` (regido pela revisão de [`ADR-007`](../specs/adr/ADR-007-react19-frontend-and-context-safety.md)) foi **100% aprovado** por `revisor` e `qa`, elevando a suíte frontend para **`44/44` testes Vitest PASS (`12` arquivos)** + `typecheck` + `vite build` OK:

1. **Identidade & Sistema de Design Semântico (`ADR-007 §3`):**
   - Direção visual **Private Banking** no Shell, Login e cartões de KPI combinada com **Swiss Grid** nas tabelas operacionais e contábeis, preservando a marca **Mourão Clareza** (Marinho, Dourado e Marfim).
   - **11 tokens semânticos CSS (`--clz-*`)** suportando `data-theme="light"` e `data-theme="dark"` com contraste **WCAG AA ($\ge 4.5:1$)** e `font-variant-numeric: tabular-nums` obrigatório em `Money`, KPIs e tabelas numéricas.
2. **Zero-Trust & CSP Estrita (`ADR-007 §1` / `ADR-008`):**
   - `safeThemeStorage` com allowlist fechada (`"light" | "dark"`) no `localStorage` (sem papéis, permissões, tokens ou segredos) e `applyInitialTheme()` síncrono em `src/main.tsx` — zero `<script>` inline em `index.html` e zero CDNs/fontes externas, preservando `default-src 'self'; script-src 'self'`.
3. **Anatomia do Shell & Estados Visuais (`ADR-007 §4`):**
   - **Sidebar fixa** (com menu hambúrguer colapsável em desktop e mobile/tablet, filtrada estritamente pelas permissões de `GET /api/v1/me`) + **Topbar enxuta** (seletor empresa/filial, `ThemeToggleButton` exibindo o estado atual, Minha Conta e Sair) e estados completos (`loading`/skeleton, `empty`, `error` RFC 9457, `disabled` e `prefers-reduced-motion`).
