# ROADMAP MASTER — Mourão Clareza Contábil e Financeira (Java 21 + React 19 SDD)

Este documento governa a ordem de execução das Sprints, Épicos e Tasks da refatoração para **Java 21 (Spring Boot 3.3) + React 19 (Vite 6 + TypeScript)**, detalhada integralmente em [`docs/PLANO_REFATORACAO_JAVA_REACT_SDD.md`](./PLANO_REFATORACAO_JAVA_REACT_SDD.md) e auditada/alinhada com o schema SQL real em [`docs/PLANO_CORRECAO_BACKEND_ALINHAMENTO_SQL_PERFORMANCE.md`](./PLANO_CORRECAO_BACKEND_ALINHAMENTO_SQL_PERFORMANCE.md).

> **Nota sobre o legado:** A documentação e os relatórios das Fases 0 a 3 do protótipo anterior (Node.js / Vinext / Prisma) encontram-se congelados exclusivamente em [`legacy/docs/`](../legacy/docs) para fins de consulta histórica e verificação de paridade.

---

## Status Global do Roadmap SDD

| Iniciativa / Épico | Sprints | Tasks | Status | Gate de Transição |
|---|---|---|---|---|
| **INIT-01 / EPIC-01:** Fundação Monorepo, Specs & Flyway (`V1`–`V9`) | Sprint 0 | `CLZ-001`, `CLZ-002`, `CLZ-003` | `APROVADA` | `AUTO_ADVANCE: true` |
| **INIT-01 / EPIC-02:** Shared Kernel (RLS, RBAC, Idempotência, Auditoria, Cursores) | Sprint 1 | `CLZ-004`, `CLZ-005`, `CLZ-006` + `FIX-01`, `FIX-02`, `FIX-07` | `APROVADA` | `AUTO_ADVANCE: true` |
| **INIT-02 / EPIC-03:** IAM, Sessão Verificada (`user_sessions`) & Seletor de Contexto | Sprint 2 | `CLZ-007`, `CLZ-008`, `CLZ-009`, `CLZ-010` + `FIX-03` | `APROVADA` | `AUTO_ADVANCE: true` |
| **INIT-02 / EPIC-04:** Núcleo Financeiro AP/AR (`payables`/`receivables`), Catálogos (`counterparties`/`financial_categories`/`cost_centers`/`financial_accounts`), Baixas (`payments`/`receipts`) & Eventos (`V1`–`V6`) | Sprints 3–4 | `CLZ-011`, `CLZ-012`, `CLZ-013`, `CLZ-014` + `FIX-04`, `FIX-05`, `FIX-06` | `APROVADA` | `AUTO_ADVANCE: true` |
| **INIT-02 / EPIC-05:** Importação Bancária OFX/CSV (`bank_imports`/`bank_transactions`) & Conciliação (`bank_reconciliation_groups`/`items`/`reversals` — `V7`) | Sprints 5–6 | `CLZ-015`, `CLZ-016`, `CLZ-017` | `APROVADA` | `AUTO_ADVANCE: true` |
| **INIT-03 / EPIC-06:** Frontend React 19 Completo (Design System, Workspace Financeiro & Conciliação + Hardening AP/AR & `V9`) | Sprint 7 | `CLZ-018`, `CLZ-019` | `APROVADA` | `AUTO_ADVANCE: true` |
| **INIT-04 / EPIC-07:** Motor Contábil de Partidas Dobradas (Fase 4 — Diário (`journal_entries`/`journal_entry_lines`), Plano de Contas (`accounts`), Períodos (`accounting_periods`), Integração Automática (`V11`), Razão, Balancete, DRE) | Sprints 8–10 | `CLZ-020`, `CLZ-021`, `CLZ-022` | `APROVADA` | `AUTO_ADVANCE: true` |
| **INIT-04 / EPIC-08:** Hardening, Observabilidade, Cutover & Descomissionamento do Legado (`ADR-008`) | Sprints 11–12 | `CLZ-023`, `CLZ-024`, `CLZ-025` | `ATIVA` | Requer validação final (`CLZ-025`) |
| **INIT-05 / EPIC-09:** Gestão IAM, Multiempresa, Usuários, Papéis & Sessões (`V13` / `ADR-009`) | Sprints 13–14 | `CLZ-026`, `CLZ-027`, `CLZ-028` | `APROVADA` | `AUTO_ADVANCE: true` |

---

## Progresso Detalhado por Task (`CLZ-001` a `CLZ-028` + `FIX-01` a `FIX-07`)

- [x] **`CLZ-001`** — Bootstrap do Monorepo SDD (`specs/`, `backend/`, `frontend/`, `legacy/`)
- [x] **`CLZ-002`** — Portabilidade das Migrations SQL (`V1` a `V7`) + `V8__user_sessions_and_auth_hardening.sql` (incluindo `app.resolve_session_token` `SECURITY DEFINER`) no Flyway
- [x] **`CLZ-003`** — Configuração HikariCP (`auto-commit: false`, sem JPA/Hibernate) e infraestrutura base Spring Boot 3.3 (`@Bean Clock`)
- [x] **`CLZ-004`** — `AuthenticatedTenantContext`, `TenantContextHolder` e `RlsTransactionExecutor` (`SET LOCAL ROLE clarity_app` + `set_config`)
- [x] **`CLZ-005` + `FIX-01` + `FIX-02`** — `IdempotencyExecutor` (`idempotency_records` `V3`, regex `^[A-Za-z0-9._:-]{8,128}$`, header `Idempotency-Replayed`) e `AuditTrailService` (`audit_logs` `V1`, `entity_id` UUID, `before_data`/`after_data`/`metadata`, `integrity_hash` SHA-256)
- [x] **`CLZ-006`** — Value Object `Money` (`NUMERIC(19,4)`), `DomainIds`, `BoundCursorCodec` e `GlobalExceptionHandler` (RFC 9457)
- [x] **`CLZ-007` + `FIX-03`** — `IdentityAccessDirectoryService` (alinhado com as 11 colunas de `app.resolve_identity_access` e regra RLS de escopo `BRANCH`), `RolePermissionsCatalog` e `GET /api/v1/me` (1 único round-trip via cache de request)
- [x] **`CLZ-008` + `FIX-03`** — `ClarezaAuthenticationFilter` e `ClarezaSecurityConfig` (`app.resolve_session_token` + unificação de fallback header de teste)
- [x] **`CLZ-009`** — Cliente HTTP tipado (`http-client.ts`), `identity-client.ts` e `safeNavigationStorage` (*Zero-Trust*)
- [x] **`CLZ-010`** — `ApplicationContext.tsx` à prova de condição de corrida (`AbortController` + sequência monotônica) e Shell Principal
- [x] **`CLZ-011` + `FIX-04` + `FIX-06`** — Catálogos Financeiros (`counterparties`, `financial_categories`, `cost_centers`, `financial_accounts` em `V5`/`V6`) com paginação keyset SQL real e tratamento de `409 FINANCIAL_CATALOG_CONFLICT`
- [x] **`CLZ-012` + `FIX-05` + `FIX-06`** — Títulos Financeiros AP/AR (`payables` / `receivables` em `V1`/`V5`/`V6`), filtro `OVERDUE` em SQL e `getSummary()` com agregação SQL nativa (`SUM(...) FILTER (WHERE ...)`)
- [x] **`CLZ-013` + `FIX-05`** — Baixas Financeiras Parciais e Integrais via log append-only (`payments` / `receipts`) acionando triggers `payments_refresh_projection` / `receipts_refresh_projection` do PostgreSQL
- [x] **`CLZ-014` + `FIX-05`** — Estorno de Baixas (`payment_reversals` / `receipt_reversals`), Cancelamento controlado de títulos e listagem keyset de eventos financeiros imutáveis
- [x] **`CLZ-015`** — Parsers determinísticos de extratos bancários OFX 1.x/2.x e CSV (`BankStatementParser`) com `content_hash` e `fingerprint` SHA-256 (`BankMovementHashCalculator`)
- [x] **`CLZ-016`** — Gestão de Contas Bancárias (`financial_accounts`), Importação Idempotente (`bank_imports` + `bank_transactions` em `V7`) e Listagem Keyset de Movimentos
- [x] **`CLZ-017`** — Motor de Sugestão Determinística (score 0–100), Pareamento Atômico `1:1` (`bank_reconciliation_groups` + `bank_reconciliation_items`) e Reversão Append-Only (`bank_reconciliation_reversals`)
- [x] **`CLZ-018`** — Workspace Financeiro Completo em React 19 (Listagem AP/AR, Criação, Baixa, Estorno, Cancelamento, Timeline de Eventos + Hardening AP/AR estrito, `RolePermissionsCatalog` fail-closed e `V9__harden_user_sessions_privileges.sql`)
- [x] **`CLZ-019`** — Workspace de Conciliação Bancária em React 19 (Contas, Upload OFX/CSV, Leituras keyset `GET /bank-statement-imports` e `GET /reconciliations`, `activeReconciliationId`, Sugestões, Pareamento e Reversão)
- [x] **`CLZ-020`** — Motor Contábil de Partidas Dobradas (`V10__accounting_periods_and_controls.sql` sobre `journal_entries`/`journal_entry_lines` de `V1`, `accounts`, `accounting_periods`, advisory lock de período, `requireCompanyScope()`, `33/33` Maven/Testcontainers + `24/24` Vitest — `ADR-004`)
- [x] **`CLZ-021`** — Integração de Eventos Financeiros/Conciliação com Lançamentos Contábeis e Estornos (`V11__accounting_posting_rules.sql`, `GET/PUT /accounting/posting-settings`, `source_type`/`source_id`, `reverses_entry_id`, `37/37` Maven/Testcontainers — `ADR-004 §4`)
- [x] **`CLZ-022`** — Relatórios Contábeis Derivados em SQL (Balancete de Verificação, Razão Analítico keyset e DRE com drill-down sobre `POSTED`/`REVERSED`) no Backend e Frontend (`37/37` Maven + `28/28` Vitest)
- [x] **`CLZ-023`** — Observabilidade Estruturada JSON sem PII (`RequestCorrelationFilter.REQUEST_ID_ATTR`, `MDC`), Métricas Micrometer de baixa cardinalidade e Health Checks Profundos (`PostgreSqlRlsReadinessHealthIndicator`, `show-details: never`, `hasAuthority("audit.read")` — `ADR-008 §2`)
- [x] **`CLZ-024`** — Hardening HTTP (`CSP`, `HSTS`, CORS estrito, `SecurityConfigurationGuard`, Rate Limiting em 2 estágios `429 RATE_LIMIT_EXCEEDED`) e Bateria Final de Testes de Segurança, Multi-Tenant e Concorrência (`41/41` Maven/Testcontainers `V1`–`V12`, `0` skipped + `33/33` Vitest — `ADR-008 §3`)
- [x] **Extras concluídos em `main` (`14bdb94`)** — Autenticação real por senha (`V12__auth_login_credentials_lookup.sql`, `POST /api/v1/auth/login` e `/logout`, BCrypt + `HttpOnly user_sessions`, `LoginPage.tsx`, OpenAPI `33` paths / `43` ops / `81` schemas) + Stack Docker `ADR-008` (`backend/Dockerfile`, `frontend/Dockerfile`, `nginx.conf`, `docker-compose.yml` prod, `docker-compose.dev.yml` `--profile demo`, `docker-compose.demo.yml` zero-`.env`, `scripts/seed-*`, `.env.example` e `README.md`)
- [ ] **`CLZ-025` (ÚNICA TASK RESTANTE — `27/28`, aguarda validação final humana)** — Cutover Final e Arquivamento/Descomissionamento Definitivo do Legado ([`CHECKLIST_CUTOVER_CLZ025.md`](./CHECKLIST_CUTOVER_CLZ025.md) / `ADR-008 §4`)
- [x] **`CLZ-026` (`EPIC-09` — `APROVADA`, `V13` / `ADR-009`)** — Empresas (`companies`), Filiais (`branches`), Catálogo de Papéis (`roles`) e Hardening `V13__iam_administration_controls.sql` (RLS sem recursão com `users.manage`/`companies.manage`, sync `users -> auth_identities`, guarda última empresa ativa, `REVOKE DELETE` físico, allowlist `ClarezaMetrics` e `ON CONFLICT DO UPDATE` em `seed-demo-user.sql`)
- [x] **`CLZ-027` (`EPIC-09` — `APROVADA`, `ADR-009` + OpenAPI `v1.2.0` `48` paths / `62` ops / `110` schemas)** — Usuários (`users`), Memberships (`memberships`), Troca/Reset de Senha (`<= 72` bytes UTF-8 BCrypt, `currentPassword` dentro de `IdempotencyExecutor`) e Sessões Ativas (`/me/password`, `/me/sessions`, `/iam/sessions`, `allowWithoutBranch`, `last_login_at`, anti-escalonamento, anti-lockout concorrente `LAST_ADMIN_PROTECTED` e Zero-PII — `44/44` Maven/Testcontainers PASS)
- [x] **`CLZ-028` (`EPIC-09` — `APROVADA`, `ADR-009` + `ADR-007`)** — Workspace de Administração IAM (Empresas/Filiais, Usuários & Memberships, Papéis e Sessões) + Painel Minha Conta no Frontend React 19 (*Zero-Trust* no `localStorage`, `37/37` Vitest PASS, `typecheck` e `vite build` OK)

---

## Regras Arquiteturais de Ouro (`V1` a `V13`)

1. **Alinhamento 100% com o Schema SQL Real (`V1` a `V13`):**
   - **Proibido inventar tabelas paralelas.** Todas as queries devem reutilizar exclusivamente o schema Flyway aplicado (`V1`–`V13`), incluindo `tenants`, `companies`, `branches`, `users`, `auth_identities`, `roles`, `permissions`, `role_permissions`, `memberships`, `user_sessions` (`V1`/`V2`/`V8`/`V9`/`V12`/`V13`), `journal_entries` e `journal_entry_lines` (`V1`), `accounts` e `accounting_periods` (`V10`) e `accounting_posting_settings` + `accounting_account_id` (`V11`), conforme [`ADR-004`](../specs/adr/ADR-004-accounting-engine-double-entry.md) e [`ADR-009`](../specs/adr/ADR-009-iam-administration-and-session-lifecycle.md).
2. **Projeções Governadas por Eventos Append-Only:**
   - Respeitar sempre as triggers de guarda de projeção (`pg_trigger_depth()`) do PostgreSQL.
3. **Paginação Keyset e Agregação no Banco:**
   - Todo método paginado deve aplicar `BoundCursorCodec.decodeCursor` na cláusula `WHERE` via comparação de tupla `(col, id) > (?, ?)` ou `(col, id) < (?, ?)`, e todo relatório/sumário contábil ou financeiro deve agregar diretamente via SQL (`SUM(...) FILTER (WHERE ...)`).
