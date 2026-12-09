# ESTADO ATUAL — Mourão Clareza Contábil e Financeira

**Última atualização:** 2026-12-06  
**Repositório Oficial:** `/home/luiz/IdeaProjects/clareza-contabil`  
**Épico Ativo:** `EPIC-08` (Sprints 11–12 — Observabilidade, Hardening HTTP/Segurança, Cutover & Descomissionamento do Legado)  
**Task Ativa:** `CLZ-025` (Cutover Final e Arquivamento Definitivo do Legado — única task restante, aguardando validação final humana conforme [`docs/CHECKLIST_CUTOVER_CLZ025.md`](./CHECKLIST_CUTOVER_CLZ025.md))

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

## 4. Fechamento de `CLZ-023` e `CLZ-024` (`EPIC-08` — APROVADAS) & Único Passo Restante (`CLZ-025`)

`CLZ-023` e `CLZ-024` (Backend + Frontend) foram concluídas e aprovadas integralmente nos gates de revisão adversarial (`revisor`: **0 bloqueantes, 0 importantes**) e qualidade (`qa`: **`40/40` testes Maven/Testcontainers `V1`–`V11` PASS, `0` skipped** + **`30/30` Vitest PASS** em 9 arquivos + `typecheck` + `vite build`):

1. **`CLZ-023` (APROVADA — Observabilidade Estruturada sem PII, Métricas Micrometer & Probes Seguras — `ADR-008 §2`):**
   - Logging JSON estruturado (`NDJSON`) sem PII (`logback-spring.xml`, `RequestCorrelationFilter.REQUEST_ID_ATTR`, `MDC` com `requestId`/`tenantId`/`companyId`/`branchId`/`userId` e `httpPath` sanitizado/truncado sem `queryString`, `StatementCreatorUtils` em `WARN`, zero `rejectedValue`/PII em logs).
   - Métricas Micrometer de baixa cardinalidade (`clareza.*` com normalização/allowlist da tag `operation` sem UUIDs + HTTP/HikariCP) e probes separadas `/actuator/health/liveness` + `/readiness` (`PostgreSqlRlsReadinessHealthIndicator` verificando `clarity_app` e `rolbypassrls = false` com timeout curto, sem `Flyway.info()` por probe, `show-details: never` na porta pública e `.hasAuthority("audit.read")` em `/actuator/metrics/**` e `/prometheus`).
2. **`CLZ-024` (APROVADA — Hardening HTTP/CORS/Rate Limit em 2 Estágios & Suíte Final de Segurança/Concorrência — `ADR-008 §3`):**
   - Cabeçalhos HTTP (`CSP`, `HSTS` via `AnyRequestMatcher.INSTANCE`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store`), CORS estrito (`.cors(Customizer.withDefaults())`), `SecurityConfigurationGuard` (*fail-fast* em `prod`/`production`/`staging` e bloqueio de `CORS *` com `allow-credentials=true`), rate limiting em 2 estágios (`PreAuthIpRateLimitFilter` + `AuthenticatedTenantRateLimitFilter` via `server.forward-headers-strategy=native` e cap `maxEntries` LRU/*fail-closed* $\rightarrow$ `429 RATE_LIMIT_EXCEEDED` RFC 9457 + `Retry-After`) e suíte `SecurityAndMultiTenantHardeningIntegrationTest` (`40/40` PASS).
   - Frontend React 19 preparado para `429 RATE_LIMIT_EXCEEDED` (`Retry-After`), `ApplicationErrorBoundary` seguro, CSP estrita e consistência operacional (`30/30` Vitest em 9 arquivos + `typecheck` + `build` PASS).
3. **`CLZ-025` (ÚNICA TASK RESTANTE — aguarda validação final humana):**
   - Executar o runbook de Go/No-Go, janela de cutover e descomissionamento controlado de `legacy/` descrito em [`docs/CHECKLIST_CUTOVER_CLZ025.md`](./CHECKLIST_CUTOVER_CLZ025.md) e [`ADR-008 §4`](../specs/adr/ADR-008-observability-hardening-and-cutover.md).
