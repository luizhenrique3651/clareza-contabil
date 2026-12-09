# ADR-004: Motor Contábil de Partidas Dobradas, Plano de Contas, Períodos Fiscais e DRE Derivada (`EPIC-07`)

- **Status:** ACCEPTED (Especificação SDD fechada e endurecida após revisão adversarial para `EPIC-07` — `CLZ-020` a `CLZ-022`, auditada contra `V1__init.sql`, `V2__identity_bootstrap_and_branch_rls.sql` e `V6__phase_two_hardening.sql`)
- **Data:** 2026-12-06
- **Aplica-se a:** `accounting`, `financial`, `reconciliation`, `shared`
- **Tasks Relacionadas:** `CLZ-020`, `CLZ-021`, `CLZ-022`

---

## 1. Contexto e Auditoria Direta do Schema PostgreSQL (`V1`–`V9`)

A inspeção direta das migrations Flyway em `backend/src/main/resources/db/migration/V1__init.sql` (linhas 22, 303–371 e 649–820) e `V2__identity_bootstrap_and_branch_rls.sql` (linhas 55–96) estabelece o estado exato já persistido no PostgreSQL:

1. **Estruturas contábeis JÁ EXISTENTES em `V1__init.sql` (reutilização obrigatória — proibida qualquer tabela paralela):**
   - **Enum:** `journal_entry_status AS ENUM ('DRAFT', 'POSTED', 'REVERSED')`.
   - **Tabela `journal_entries`** (cabeçalho do lançamento contábil):
     - Colunas: `id`, `tenant_id`, `company_id`, `branch_id` (nullable), `entry_number` (`UNIQUE (tenant_id, company_id, entry_number)`), `entry_date`, `description`, `source_type`, `source_id`, `status::journal_entry_status`, `posted_at`, `reverses_entry_id`, `created_by_id`, `updated_by_id`, `created_at`, `updated_at`.
     - FKs compostas: `(tenant_id, company_id) -> companies(tenant_id, id)`, `(tenant_id, company_id, branch_id) -> branches(tenant_id, company_id, id)`, `(tenant_id, company_id, reverses_entry_id) -> journal_entries(tenant_id, company_id, id)`.
     - Constraints: `journal_entries_posted_at_consistency` (`DRAFT` exige `posted_at IS NULL`; `POSTED`/`REVERSED` exige `posted_at IS NOT NULL`) e `journal_entries_not_self_reversing`.
     - Triggers ativas:
       - `journal_entries_set_updated_at` (`BEFORE UPDATE`)
       - `journal_entries_immutability_guard` (`BEFORE UPDATE OR DELETE`): permite edição/exclusão apenas em `DRAFT`; permite transição `DRAFT -> POSTED` e `POSTED -> REVERSED` (nesta última, proíbe alterar qualquer campo de negócio e exige que já exista um lançamento de estorno `POSTED` apontando `reverses_entry_id = OLD.id`); bloqueia qualquer mutação em `REVERSED`.
       - `journal_entries_balance_check` (`CONSTRAINT TRIGGER AFTER INSERT OR UPDATE DEFERRABLE INITIALLY DEFERRED`): exige `line_count >= 2` e `SUM(debit) = SUM(credit)` para todo lançamento `POSTED` ou `REVERSED`.
     - RLS (`V2`): `branch_isolation` (`tenant_id = app.current_tenant_id() AND app.can_access_record(company_id, branch_id)`).
   - **Tabela `journal_entry_lines`** (partidas do lançamento — **nome real em `V1__init.sql`**):
     - Colunas: `id`, `tenant_id`, `company_id`, `journal_entry_id`, `line_number` (`> 0`, `UNIQUE (tenant_id, company_id, journal_entry_id, line_number)`), `account_code varchar(60)`, `account_name varchar(180)`, `description`, `debit numeric(19,4)`, `credit numeric(19,4)`, `cost_center_code varchar(60)`, `created_at`.
     - FK composta: `(tenant_id, company_id, journal_entry_id) -> journal_entries(tenant_id, company_id, id) ON DELETE CASCADE`.
     - Constraint `journal_entry_lines_one_side_only`: `(debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)`.
     - Triggers ativas:
       - `journal_entry_lines_guard` (`BEFORE INSERT OR UPDATE OR DELETE`): proíbe reparenting e **exige que o cabeçalho `journal_entries` esteja em `status = 'DRAFT'` durante `INSERT`, `UPDATE` ou `DELETE` de linhas**.
       - `journal_entry_lines_balance_check` (`CONSTRAINT TRIGGER DEFERRABLE INITIALLY DEFERRED`): revalida equilíbrio das partidas dobradas no `COMMIT`.
     - RLS (`V2`): `journal_entry_lines_isolation` herdando o escopo `app.can_access_record(entry.company_id, entry.branch_id)` do cabeçalho pai.

2. **Divergências resolvidas nesta revisão do ADR-004:**
   - Versões anteriores de `docs/ROADMAP_MASTER.md` citavam incorretamente que `V1__init.sql` já possuía `accounts` e `journal_lines`. A auditoria direta de `V1`–`V9` comprovou que:
     - O nome real da tabela de partidas em `V1__init.sql` é **`journal_entry_lines`** (não `journal_lines`). Criar `journal_lines` seria criar tabela paralela — **estritamente proibido**.
     - Nenhuma tabela de Plano de Contas (`accounts` ou `chart_of_accounts`) nem de Períodos Contábeis (`accounting_periods`) existe ainda em `V1`–`V9` (a `V9__harden_user_sessions_privileges.sql` já foi aplicada para hardening de `user_sessions`).
   - Portanto, a futura migration **`V10__accounting_periods_and_controls.sql`** criará o Plano de Contas sob o nome canônico **`accounts`** (eliminando qualquer menção a `chart_of_accounts`), criará **`accounting_periods`**, e evoluirá **`journal_entry_lines`** *in-place* via `ALTER TABLE` adicionando FKs compostas opcionais `account_id` e `cost_center_id`, preservando 100% de compatibilidade com `V1`–`V9`.

---

## 2. Decisões Arquiteturais Inegociáveis

### 2.1. Coreografia Obrigatória de Postagem e Estorno (Respeito às Triggers de `V1`)
Como `journal_entry_lines_guard` exige que o lançamento pai esteja em `DRAFT` ao inserir linhas, e `journal_entries_immutability_guard` exige que o estorno já esteja `POSTED` antes de marcar o original como `REVERSED`, o backend Java (`JournalEntryService`) deve executar dentro da mesma transação `RlsTransactionExecutor` (após adquirir o advisory lock do período, seção 2.3):

1. **Criação com postagem imediata (`postImmediately = true`):**
   - Valida que `sourceType` informado pelo cliente **não** é `'REVERSAL'` (valor reservado exclusivamente ao endpoint `/reverse`; rejeitar com `422 VALIDATION_ERROR` / `RESERVED_SOURCE_TYPE`).
   - Passo 1: `INSERT INTO journal_entries (..., status, posted_at, ...) VALUES (..., 'DRAFT'::journal_entry_status, NULL, ...)`
   - Passo 2: `INSERT INTO journal_entry_lines (..., account_id, account_code, account_name, cost_center_id, cost_center_code, debit, credit, ...)` para todas as $\ge 2$ partidas (valores estritamente não-negativos, lado único positivo).
   - Passo 3: `UPDATE journal_entries SET status = 'POSTED'::journal_entry_status, posted_at = ?, updated_by_id = ? WHERE id = ?`
2. **Estorno contábil (`POST /api/v1/accounting/entries/{id}/reverse`):**
   - Passo 1: Bloqueia o lançamento original com `SELECT ... FOR UPDATE`; valida `status = 'POSTED'` (caso contrário `409 JOURNAL_ENTRY_NOT_POSTED` ou `409 JOURNAL_ENTRY_ALREADY_REVERSED`).
   - Passo 2: Adquire o advisory lock do período de `reversalDate` e insere novo cabeçalho de estorno como `DRAFT` com `reverses_entry_id = original.id`, `branch_id = original.branch_id` (obrigatório manter o mesmo escopo de filial do lançamento original), `entry_date = reversalDate`, `source_type = 'REVERSAL'`, `source_id = original.id`.
   - Passo 3: Insere linhas invertidas (`debit = original.credit`, `credit = original.debit`, preservando `account_id`, `account_code`, `account_name`, `cost_center_id`, `cost_center_code`).
     - **Exceção controlada para conta/centro de custo inativado após postagem:** Se uma conta ou centro de custo foi inativado (`is_active = false`, porém `deleted_at IS NULL`) após a postagem do lançamento original, o estorno **permanece permitido** exclusivamente porque a linha pertence a um estorno (`reverses_entry_id IS NOT NULL`) referenciando exatamente a mesma conta/centro de custo presente no lançamento original.
   - Passo 4: `UPDATE` no lançamento de estorno para `status = 'POSTED'`, `posted_at = now`.
   - Passo 5: `UPDATE` no lançamento original para `status = 'REVERSED'`, `updated_by_id = actorUserId` (sem tocar em nenhum outro campo de negócio).

### 2.2. Regra Matemática de Relatórios (Diário, Razão, Balancete e DRE — `CLZ-022`)
- **Inclusão obrigatória de `POSTED` e `REVERSED`:** Como o estorno cria um segundo lançamento `POSTED` com valores invertidos enquanto marca o original como `REVERSED`, **todo relatório contábil (Diário, Razão, Balancete e DRE) DEVE agregar linhas de `journal_entries` com `status IN ('POSTED', 'REVERSED')` (equivalente a `posted_at IS NOT NULL`)**, excluindo exclusivamente `DRAFT`.
  - Filtrar apenas `status = 'POSTED'` seria um bug contábil grave: excluiria o lançamento original e somaria apenas o estorno negativo, corrompendo saldos.
- **Fórmula Canônica de Sinais da DRE por `dre_group` (SQL nativo `NUMERIC(19,4)`):**
  Toda agregação é executada diretamente no PostgreSQL sobre `journal_entry_lines` unida a `accounts` e `journal_entries` (`status IN ('POSTED', 'REVERSED')` no intervalo `[fromDate, toDate]`):

  | Rubrica / `dre_group` | Natureza | Fórmula SQL na Competência | Sinal na Composição da DRE |
  |---|---|---|---|
  | `GROSS_REVENUE` (Receita Bruta) | Credora | `COALESCE(SUM(l.credit - l.debit), 0.0000)` | `+` |
  | `REVENUE_DEDUCTIONS` (Deduções / Impostos s/ Venda) | Devedora | `COALESCE(SUM(l.debit - l.credit), 0.0000)` | `-` |
  | **`NET_REVENUE` (Receita Líquida)** | Derivada | `GROSS_REVENUE - REVENUE_DEDUCTIONS` | Subtotal |
  | `COGS` (CMV / CPV / CSP) | Devedora | `COALESCE(SUM(l.debit - l.credit), 0.0000)` | `-` |
  | **`GROSS_PROFIT` (Lucro Bruto)** | Derivada | `NET_REVENUE - COGS` | Subtotal |
  | `OPERATING_EXPENSES` (Despesas Operacionais) | Devedora | `COALESCE(SUM(l.debit - l.credit), 0.0000)` | `-` |
  | **`OPERATING_INCOME` (Resultado Operacional / EBIT)** | Derivada | `GROSS_PROFIT - OPERATING_EXPENSES` | Subtotal |
  | `FINANCIAL_REVENUE` (Receitas Financeiras) | Credora | `COALESCE(SUM(l.credit - l.debit), 0.0000)` | `+` |
  | `FINANCIAL_EXPENSE` (Despesas Financeiras) | Devedora | `COALESCE(SUM(l.debit - l.credit), 0.0000)` | `-` |
  | **`FINANCIAL_RESULT` (Resultado Financeiro Líquido)** | Derivada | `FINANCIAL_REVENUE - FINANCIAL_EXPENSE` | Subtotal |
  | **`EBT` (LAIR — Resultado Antes dos Tributos)** | Derivada | `OPERATING_INCOME + FINANCIAL_RESULT` | Subtotal |
  | `INCOME_TAX` (IRPJ / CSLL) | Devedora | `COALESCE(SUM(l.debit - l.credit), 0.0000)` | `-` |
  | **`NET_INCOME` (Lucro / Prejuízo Líquido)** | Derivada | `EBT - INCOME_TAX` | Total |

  - Estornos e ajustes de sinal oposto compensam-se naturalmente dentro de cada rubrica (ex.: estorno de venda debita `GROSS_REVENUE`, reduzindo `SUM(credit - debit)`).
  - Nenhuma rubrica da DRE é editável manualmente nem alimentada por constantes; cada rubrica retorna rastreabilidade até os `journal_entries` de origem.
- **Precisão e Fuso Horário (`ADR-005`):** Todos os valores usam `Money` (`BigDecimal` escala `4`, `NUMERIC(19,4)`), e datas correntes padrão (`reversalDate`, referência de competência) usam `America/Manaus`.

### 2.3. Governança de Períodos Contábeis (`accounting_periods`) e Serialização Concorrente
- **Máquina de estados fechada (`accounting_period_status`):**
  - `OPEN` (implícito quando não existe linha na tabela, ou explícito): permite criar/editar/excluir rascunhos, postar e estornar lançamentos com `entry_date` naquele mês.
  - `CLOSED`: bloqueia `INSERT`, `UPDATE` (validando tanto `OLD.entry_date` quanto `NEW.entry_date` para impedir mover `DRAFT` de mês fechado para aberto ou vice-versa) e `DELETE` em `journal_entries` e `journal_entry_lines` cuja competência esteja fechada (`409 ACCOUNTING_PERIOD_CLOSED`).
  - `REOPENED`: exige fechamento prévio (`closed_at IS NOT NULL`, `closed_by_id IS NOT NULL`) e justificativa auditada com ao menos 10 caracteres (`length(btrim(reopen_reason)) >= 10`) gravada em `accounting_periods` e `audit_logs` (`AuditTrailService`).
  - Transições válidas garantidas em trigger PostgreSQL (`accounting_periods_state_guard`):
    - `INSERT`: apenas `OPEN` ou `CLOSED` (proibido inserir diretamente como `REOPENED`).
    - `UPDATE`: apenas `OPEN -> CLOSED`, `CLOSED -> REOPENED` e `REOPENED -> CLOSED` (proibido retornar a `OPEN`, repetir estado ou alterar `year`/`month`/`tenant_id`/`company_id`).
    - Ao entrar em `CLOSED`, a trigger verifica atomicamente que **não existe nenhum `journal_entries` com `status = 'DRAFT'`** na competência (`409 ACCOUNTING_PERIOD_HAS_DRAFTS`).
- **Prevenção de condição de corrida (TOCTOU) via `pg_advisory_xact_lock` compartilhado:**
  - Toda operação que fecha/reabre competência (`closePeriod`, `reopenPeriod`) **E** toda operação que escreve/posta/estorna/exclui lançamento (`createEntry`, `postEntry`, `reverseEntry`, edição/exclusão de `DRAFT`) DEVE adquirir na mesma transação `RlsTransactionExecutor` o lock transacional determinístico:
    ```sql
    SELECT pg_advisory_xact_lock(
      hashtextextended('accounting_period:' || ? || ':' || ? || ':' || ?, 0)
    )::text
    ```
    onde os argumentos são `(tenantId, companyId, "YYYY-MM")` (em `UPDATE` que altere o mês de um `DRAFT`, adquirir ambos os locks em ordem lexicográfica crescente de `"YYYY-MM"` para evitar deadlock).
  - Isso elimina integralmente a corrida em que `closePeriod` passa pela checagem de zero `DRAFT`s ao mesmo tempo em que outra transação insere um `DRAFT` ou posta um lançamento no mês que está sendo fechado.
- **Estorno de lançamento de período já fechado:**
  - Se o usuário solicitar `reversalDate` dentro do mês fechado, o banco e o serviço rejeitam com `409 ACCOUNTING_PERIOD_CLOSED` (exigindo reabertura formal).
  - Se o usuário informar `reversalDate` em um mês subsequente `OPEN`/`REOPENED`, o lançamento de estorno é postado no mês aberto (preservando intacto o saldo fechado do mês anterior), e a transição de status `POSTED -> REVERSED` no cabeçalho original é permitida exclusivamente pela trigger por já existir o estorno `POSTED` vinculado via `reverses_entry_id`.

### 2.4. Segurança, RLS, Idempotência, Auditoria e Armadilhas Críticas para `dev-back` (`ADR-002`, `ADR-006`)
- Todas as operações de leitura e escrita rodam dentro de `RlsTransactionExecutor` (`SET LOCAL ROLE clarity_app`).
- Permissões RBAC (padrão *fail-closed* de `RolePermissionsCatalog.expandEffectivePermissions` + `AuthenticatedTenantContext`, sem escalonamento de privilégio):
  - Leitura (`GET /api/v1/accounting/**`): `accounting.read` (expandido a partir de `accounting.view`)
  - Escrita de plano de contas e lançamentos/estornos (`POST /api/v1/accounting/accounts`, `/entries`, `/entries/{id}/post`, `/entries/{id}/reverse`): `accounting.write` (expandido a partir de `accounting.manage`)
  - Fechamento e reabertura de períodos (`POST /api/v1/accounting/periods/{year}/{month}/close` e `/reopen`): `accounting.periods.manage` (expandido a partir de `accounting.manage` ou concedido explicitamente a `OWNER`/`ADMIN`/`ACCOUNTANT`)
- **Armadilha Crítica #1 (Expansão RBAC *Fail-Closed* em `RolePermissionsCatalog` e `AuthenticatedTenantContext`):**
  - Atualmente, `RolePermissionsCatalog.expandEffectivePermissions(...)` e `AuthenticatedTenantContext.PERMISSION_EQUIVALENTS` mapeiam apenas `accounting.view -> accounting.read`, mas **não mapeiam `accounting.manage -> accounting.write` nem `accounting.periods.manage`**.
  - Em `CLZ-020`, `dev-back` DEVE:
    1. Adicionar `accounting.periods.manage` em `RolePermissionsCatalog.ALL_PERMISSIONS` e nos papéis autorizados (`OWNER`, `ADMIN`, `ACCOUNTANT`) preservando o fallback *fail-closed* (`Set.of()` para papel nulo/desconhecido);
    2. Expandir `accounting.manage` $\rightarrow$ `accounting.write` e `accounting.periods.manage` em `RolePermissionsCatalog.expandEffectivePermissions(...)` (nunca escalonando `accounting.view` ou `accounting.read` para escrita);
    3. Espelhar as equivalências estritas em `AuthenticatedTenantContext.PERMISSION_EQUIVALENTS` (`accounting.write -> accounting.manage`; `accounting.periods.manage -> accounting.manage`) e alinhar `seed.sql` / `phase-zero-seed.sql`.
- **Armadilha Crítica #2 (Escopo `BRANCH` vs RLS `app.can_access_company` em `accounts` e `accounting_periods`):**
  - `TenantContextHolder.assertCompanyAndBranchAccess(activeCompanyId, null)` delega para `AuthenticatedTenantContext.canAccessCompany(companyId)`, que intencionalmente retorna `true` para usuários de escopo exclusivamente `BRANCH` quando `companyId.equals(activeCompanyId) && !allowedBranchIds.isEmpty()`.
  - Porém, as políticas RLS de escrita (`INSERT`/`UPDATE`) em `accounts` e `accounting_periods` exigem `app.can_access_company(company_id)` (que exige escopo `COMPANY` ou `TENANT`, pois `allowedCompanyIds` é vazio para membros apenas `BRANCH` conforme `FIX-03`).
  - Se `dev-back` depender apenas de `assertCompanyAndBranchAccess`, um usuário `BRANCH` com permissão contábil passaria pelo guard Java e estouraria `SQLSTATE 42501` (`insufficient_privilege` / RLS violation) $\rightarrow$ **HTTP 500**!
  - **Obrigatório em `CLZ-020`:** Todo comando de mutação em `accounts` e `accounting_periods` deve executar antes da query um guard explícito em nível de empresa (ex.: `TenantContextHolder.requireCompanyScope()`, verificando `ctx.tenantWideAccess() || ctx.allowedCompanyIds().contains(ctx.activeCompanyId())`), lançando `AuthorizationException("FORBIDDEN", ...)` (**HTTP 403**) caso contrário.
- **Deleção lógica apenas (`accounts` e `accounting_periods`):**
  - Como `V1__init.sql` executou `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clarity_app` (motivo do hardening em `V9__harden_user_sessions_privileges.sql`), toda nova tabela herda `DELETE` automaticamente para `clarity_app`. Portanto, `V10` DEVE revogar explicitamente `DELETE` em `accounts` e `accounting_periods` (seguindo `V6:722` e `V9`). Desativação de conta ocorre via `UPDATE` (`is_active = false`, opcionalmente `deleted_at = now()` quando não referenciada).
- **Idempotência, Auditoria e Cursores:**
  - Todo `POST` exige `Idempotency-Key` (`^[A-Za-z0-9._:-]{8,128}$`), retorna header `Idempotency-Replayed: true|false` e grava `AuditTrailService` na mesma transação.
  - Listagens paginadas aplicam `BoundCursorCodec.decodeCursor` diretamente no `WHERE` SQL via comparação de tupla PostgreSQL.

---

## 3. Especificação Exata da Migration `V10__accounting_periods_and_controls.sql`

> [!IMPORTANT]
> Esta DDL é a especificação fechada para `dev-back` implementar em `backend/src/main/resources/db/migration/V10__accounting_periods_and_controls.sql` na Task `CLZ-020`. Nenhuma migration anterior (`V1`–`V9`) deve ser alterada.

```sql
-- Phase 4 / EPIC-07 (CLZ-020): Chart of Accounts (accounts), Accounting Periods (accounting_periods)
-- and in-place relational hardening on V1 journal_entries / journal_entry_lines (zero parallel tables).

CREATE TYPE account_type AS ENUM (
  'ASSET',
  'LIABILITY',
  'EQUITY',
  'REVENUE',
  'COST',
  'EXPENSE'
);

CREATE TYPE account_normal_side AS ENUM (
  'DEBIT',
  'CREDIT'
);

CREATE TYPE dre_group AS ENUM (
  'GROSS_REVENUE',
  'REVENUE_DEDUCTIONS',
  'COGS',
  'OPERATING_EXPENSES',
  'FINANCIAL_REVENUE',
  'FINANCIAL_EXPENSE',
  'INCOME_TAX'
);

CREATE TYPE accounting_period_status AS ENUM (
  'OPEN',
  'CLOSED',
  'REOPENED'
);

-- 1. Plano de Contas canônico (accounts) — nível empresa, hierárquico (sintética -> analítica)
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  parent_id uuid,
  code varchar(60) NOT NULL,
  name varchar(180) NOT NULL,
  account_type account_type NOT NULL,
  normal_side account_normal_side NOT NULL,
  dre_group dre_group,
  is_posting boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_by_id uuid NOT NULL,
  updated_by_id uuid,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  deleted_at timestamptz(6),
  CONSTRAINT accounts_tenant_id_fk FOREIGN KEY (tenant_id)
    REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT accounts_company_fk FOREIGN KEY (tenant_id, company_id)
    REFERENCES companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounts_tenant_company_id_key UNIQUE (tenant_id, company_id, id),
  CONSTRAINT accounts_tenant_company_code_key UNIQUE (tenant_id, company_id, code),
  CONSTRAINT accounts_parent_fk FOREIGN KEY (tenant_id, company_id, parent_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounts_created_by_fk FOREIGN KEY (tenant_id, created_by_id)
    REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounts_updated_by_fk FOREIGN KEY (tenant_id, updated_by_id)
    REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounts_code_format CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{0,59}$'),
  CONSTRAINT accounts_name_not_blank CHECK (btrim(name) <> ''),
  CONSTRAINT accounts_not_self_parent CHECK (parent_id IS NULL OR parent_id <> id),
  CONSTRAINT accounts_dre_group_only_pl CHECK (
    dre_group IS NULL OR account_type IN ('REVENUE', 'COST', 'EXPENSE')
  ),
  CONSTRAINT accounts_deleted_inactive CHECK (deleted_at IS NULL OR is_active = false)
);

CREATE INDEX accounts_company_code_idx ON accounts (tenant_id, company_id, code);
CREATE INDEX accounts_company_parent_idx ON accounts (tenant_id, company_id, parent_id);
CREATE INDEX accounts_company_type_posting_idx
  ON accounts (tenant_id, company_id, account_type, is_posting)
  WHERE deleted_at IS NULL AND is_active = true;

-- 2. Períodos Contábeis Mensais (accounting_periods)
CREATE TABLE accounting_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  year smallint NOT NULL,
  month smallint NOT NULL,
  status accounting_period_status NOT NULL DEFAULT 'OPEN',
  closed_at timestamptz(6),
  closed_by_id uuid,
  reopened_at timestamptz(6),
  reopened_by_id uuid,
  reopen_reason varchar(500),
  created_by_id uuid NOT NULL,
  updated_by_id uuid,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT accounting_periods_tenant_id_fk FOREIGN KEY (tenant_id)
    REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT accounting_periods_company_fk FOREIGN KEY (tenant_id, company_id)
    REFERENCES companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_periods_tenant_company_id_key UNIQUE (tenant_id, company_id, id),
  CONSTRAINT accounting_periods_tenant_company_ym_key UNIQUE (tenant_id, company_id, year, month),
  CONSTRAINT accounting_periods_closed_by_fk FOREIGN KEY (tenant_id, closed_by_id)
    REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_periods_reopened_by_fk FOREIGN KEY (tenant_id, reopened_by_id)
    REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_periods_created_by_fk FOREIGN KEY (tenant_id, created_by_id)
    REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_periods_updated_by_fk FOREIGN KEY (tenant_id, updated_by_id)
    REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_periods_year_range CHECK (year BETWEEN 2000 AND 2100),
  CONSTRAINT accounting_periods_month_range CHECK (month BETWEEN 1 AND 12),
  CONSTRAINT accounting_periods_closed_consistency CHECK (
    status <> 'CLOSED' OR (closed_at IS NOT NULL AND closed_by_id IS NOT NULL)
  ),
  CONSTRAINT accounting_periods_reopened_consistency CHECK (
    status <> 'REOPENED' OR (
      closed_at IS NOT NULL
      AND closed_by_id IS NOT NULL
      AND reopened_at IS NOT NULL
      AND reopened_by_id IS NOT NULL
      AND length(btrim(COALESCE(reopen_reason, ''))) >= 10
    )
  )
);

CREATE INDEX accounting_periods_company_status_idx
  ON accounting_periods (tenant_id, company_id, year DESC, month DESC);

-- 3. Evolução in-place de journal_entries e journal_entry_lines (V1) — ZERO tabela paralela
ALTER TABLE journal_entry_lines
  ADD COLUMN account_id uuid,
  ADD COLUMN cost_center_id uuid;

ALTER TABLE journal_entry_lines
  ADD CONSTRAINT journal_entry_lines_account_fk
    FOREIGN KEY (tenant_id, company_id, account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT journal_entry_lines_cost_center_fk
    FOREIGN KEY (tenant_id, company_id, cost_center_id)
    REFERENCES cost_centers(tenant_id, company_id, id) ON DELETE RESTRICT;

CREATE INDEX journal_entry_lines_account_id_idx
  ON journal_entry_lines (tenant_id, company_id, account_id)
  WHERE account_id IS NOT NULL;

CREATE INDEX journal_entry_lines_cost_center_id_idx
  ON journal_entry_lines (tenant_id, company_id, cost_center_id)
  WHERE cost_center_id IS NOT NULL;

-- Índice dedicado à paginação keyset de GET /api/v1/accounting/entries
CREATE INDEX journal_entries_keyset_idx
  ON journal_entries (tenant_id, company_id, entry_date DESC, entry_number DESC, id DESC);

-- Impede estorno duplicado (qualquer status) sobre o mesmo lançamento original
CREATE UNIQUE INDEX journal_entries_single_reversal_uq
  ON journal_entries (tenant_id, company_id, reverses_entry_id)
  WHERE reverses_entry_id IS NOT NULL;

-- 4. Triggers de integridade contábil
CREATE TRIGGER accounts_set_updated_at BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER accounting_periods_set_updated_at BEFORE UPDATE ON accounting_periods
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE OR REPLACE FUNCTION app.guard_account_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  parent_rec record;
  ancestor_id uuid;
  depth integer := 0;
  require_active_parent boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
      RAISE EXCEPTION 'account identity and tenant/company ownership are immutable'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    -- Bloqueia alteração de atributos estruturais de conta já referenciada em partidas
    IF NEW.code IS DISTINCT FROM OLD.code
       OR NEW.account_type IS DISTINCT FROM OLD.account_type
       OR NEW.normal_side IS DISTINCT FROM OLD.normal_side
       OR NEW.is_posting IS DISTINCT FROM OLD.is_posting THEN
      IF EXISTS (
        SELECT 1
          FROM journal_entry_lines line
         WHERE line.tenant_id = NEW.tenant_id
           AND line.company_id = NEW.company_id
           AND (line.account_id = NEW.id OR line.account_code = OLD.code)
      ) THEN
        RAISE EXCEPTION 'cannot modify code, account_type, normal_side or is_posting of account % already referenced by journal lines', OLD.id
          USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    END IF;

    -- Bloqueia troca de account_type ou conversão para analítica em pai que possui filhos ativos
    IF (NEW.account_type IS DISTINCT FROM OLD.account_type
        OR (OLD.is_posting = false AND NEW.is_posting = true)) THEN
      IF EXISTS (
        SELECT 1
          FROM accounts child
         WHERE child.tenant_id = NEW.tenant_id
           AND child.company_id = NEW.company_id
           AND child.parent_id = NEW.id
           AND child.deleted_at IS NULL
      ) THEN
        RAISE EXCEPTION 'cannot change account_type or mark account % with active children as posting', NEW.id
          USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    END IF;
  END IF;

  IF NEW.parent_id IS NOT NULL THEN
    SELECT id, account_type, is_posting, is_active, deleted_at
      INTO parent_rec
      FROM accounts
     WHERE tenant_id = NEW.tenant_id
       AND company_id = NEW.company_id
       AND id = NEW.parent_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'parent account must exist in the same company'
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    -- Permite desativar/soft-deletar conta filha mesmo quando o pai já está inativo
    require_active_parent := (
      TG_OP = 'INSERT'
      OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
      OR (NEW.is_active = true AND OLD.is_active = false)
    );

    IF require_active_parent AND (parent_rec.deleted_at IS NOT NULL OR NOT parent_rec.is_active) THEN
      RAISE EXCEPTION 'parent account must be active in the same company'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF parent_rec.is_posting THEN
      RAISE EXCEPTION 'parent account % must be synthetic (is_posting = false)', NEW.parent_id
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF parent_rec.account_type IS DISTINCT FROM NEW.account_type THEN
      RAISE EXCEPTION 'child account type % differs from parent account type %', NEW.account_type, parent_rec.account_type
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    ancestor_id := NEW.parent_id;
    WHILE ancestor_id IS NOT NULL LOOP
      depth := depth + 1;
      IF ancestor_id = NEW.id OR depth > 20 THEN
        RAISE EXCEPTION 'cyclic or excessively deep account hierarchy detected'
          USING ERRCODE = 'integrity_constraint_violation';
      END IF;
      SELECT parent_id INTO ancestor_id
        FROM accounts
       WHERE tenant_id = NEW.tenant_id
         AND company_id = NEW.company_id
         AND id = ancestor_id;
    END LOOP;
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER accounts_hierarchy_guard
  BEFORE INSERT OR UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION app.guard_account_hierarchy();

CREATE OR REPLACE FUNCTION app.guard_accounting_period_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('OPEN'::accounting_period_status, 'CLOSED'::accounting_period_status) THEN
      RAISE EXCEPTION 'invalid initial accounting period status %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.company_id IS DISTINCT FROM OLD.company_id
       OR NEW.year IS DISTINCT FROM OLD.year
       OR NEW.month IS DISTINCT FROM OLD.month THEN
      RAISE EXCEPTION 'accounting period identity and year/month are immutable'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NOT (
      (OLD.status = 'OPEN'::accounting_period_status AND NEW.status = 'CLOSED'::accounting_period_status)
      OR (OLD.status = 'CLOSED'::accounting_period_status AND NEW.status = 'REOPENED'::accounting_period_status)
      OR (OLD.status = 'REOPENED'::accounting_period_status AND NEW.status = 'CLOSED'::accounting_period_status)
    ) THEN
      RAISE EXCEPTION 'invalid accounting period transition from % to %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Bloqueia fechamento caso existam lançamentos DRAFT na competência
  IF NEW.status = 'CLOSED'::accounting_period_status THEN
    IF EXISTS (
      SELECT 1
        FROM journal_entries je
       WHERE je.tenant_id = NEW.tenant_id
         AND je.company_id = NEW.company_id
         AND je.status = 'DRAFT'::journal_entry_status
         AND EXTRACT(YEAR FROM je.entry_date)::smallint = NEW.year
         AND EXTRACT(MONTH FROM je.entry_date)::smallint = NEW.month
    ) THEN
      RAISE EXCEPTION 'cannot close accounting period %-% with pending draft journal entries',
        NEW.year, lpad(NEW.month::text, 2, '0')
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER accounting_periods_state_guard
  BEFORE INSERT OR UPDATE ON accounting_periods
  FOR EACH ROW EXECUTE FUNCTION app.guard_accounting_period_transition();

CREATE OR REPLACE FUNCTION app.guard_journal_entry_period_and_reversal()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  old_year smallint;
  old_month smallint;
  new_year smallint;
  new_month smallint;
  period_status accounting_period_status;
  orig_entry record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    old_year := EXTRACT(YEAR FROM OLD.entry_date)::smallint;
    old_month := EXTRACT(MONTH FROM OLD.entry_date)::smallint;
    SELECT status INTO period_status
      FROM accounting_periods
     WHERE tenant_id = OLD.tenant_id
       AND company_id = OLD.company_id
       AND year = old_year
       AND month = old_month;

    IF period_status = 'CLOSED'::accounting_period_status THEN
      RAISE EXCEPTION 'accounting period %-% is closed', old_year, lpad(old_month::text, 2, '0')
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;

  -- Valida coerência de escopo de filial no lançamento de estorno
  IF NEW.reverses_entry_id IS NOT NULL THEN
    SELECT branch_id, status
      INTO orig_entry
      FROM journal_entries
     WHERE tenant_id = NEW.tenant_id
       AND company_id = NEW.company_id
       AND id = NEW.reverses_entry_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'reversed journal entry % not found in company scope', NEW.reverses_entry_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF orig_entry.branch_id IS DISTINCT FROM NEW.branch_id THEN
      RAISE EXCEPTION 'reversal entry branch differs from original journal entry branch'
        USING ERRCODE = 'check_violation';
    END IF;

    IF orig_entry.status NOT IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status) THEN
      RAISE EXCEPTION 'only posted journal entries can be reversed'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  -- Permite exclusivamente a transição POSTED -> REVERSED no cabeçalho original já validada
  -- por journal_entries_immutability_guard (quando o estorno foi postado em período aberto).
  IF TG_OP = 'UPDATE'
     AND OLD.status = 'POSTED'::journal_entry_status
     AND NEW.status = 'REVERSED'::journal_entry_status THEN
    RETURN NEW;
  END IF;

  -- Em UPDATE, valida também o período de OLD.entry_date (impede mover DRAFT de mês CLOSED para OPEN)
  IF TG_OP = 'UPDATE' THEN
    old_year := EXTRACT(YEAR FROM OLD.entry_date)::smallint;
    old_month := EXTRACT(MONTH FROM OLD.entry_date)::smallint;
    SELECT status INTO period_status
      FROM accounting_periods
     WHERE tenant_id = OLD.tenant_id
       AND company_id = OLD.company_id
       AND year = old_year
       AND month = old_month;

    IF period_status = 'CLOSED'::accounting_period_status THEN
      RAISE EXCEPTION 'accounting period %-% is closed', old_year, lpad(old_month::text, 2, '0')
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  new_year := EXTRACT(YEAR FROM NEW.entry_date)::smallint;
  new_month := EXTRACT(MONTH FROM NEW.entry_date)::smallint;
  SELECT status INTO period_status
    FROM accounting_periods
   WHERE tenant_id = NEW.tenant_id
     AND company_id = NEW.company_id
     AND year = new_year
     AND month = new_month;

  IF period_status = 'CLOSED'::accounting_period_status THEN
    RAISE EXCEPTION 'accounting period %-% is closed', new_year, lpad(new_month::text, 2, '0')
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER journal_entries_period_guard
  BEFORE INSERT OR UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION app.guard_journal_entry_period_and_reversal();

CREATE OR REPLACE FUNCTION app.guard_journal_line_references_and_period()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  target_tenant uuid := COALESCE(NEW.tenant_id, OLD.tenant_id);
  target_company uuid := COALESCE(NEW.company_id, OLD.company_id);
  target_entry_id uuid := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);
  entry_rec record;
  period_status accounting_period_status;
  acc record;
  cc record;
  is_same_account_reversal boolean := false;
  is_same_cc_reversal boolean := false;
BEGIN
  SELECT entry_date, branch_id, reverses_entry_id
    INTO entry_rec
    FROM journal_entries
   WHERE tenant_id = target_tenant
     AND company_id = target_company
     AND id = target_entry_id;

  IF FOUND THEN
    SELECT status INTO period_status
      FROM accounting_periods
     WHERE tenant_id = target_tenant
       AND company_id = target_company
       AND year = EXTRACT(YEAR FROM entry_rec.entry_date)::smallint
       AND month = EXTRACT(MONTH FROM entry_rec.entry_date)::smallint;

    IF period_status = 'CLOSED'::accounting_period_status THEN
      RAISE EXCEPTION 'accounting period %-% is closed',
        EXTRACT(YEAR FROM entry_rec.entry_date)::smallint,
        lpad(EXTRACT(MONTH FROM entry_rec.entry_date)::text, 2, '0')
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- Validação da conta contábil (permite conta inativada após postagem apenas em estorno da mesma conta)
  IF NEW.account_id IS NOT NULL THEN
    SELECT code, is_posting, is_active, deleted_at
      INTO acc
      FROM accounts
     WHERE tenant_id = NEW.tenant_id
       AND company_id = NEW.company_id
       AND id = NEW.account_id;

    IF NOT FOUND OR acc.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'journal line account % is not available in company scope', NEW.account_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NOT acc.is_posting THEN
      RAISE EXCEPTION 'journal line account % must be analytical (is_posting = true)', NEW.account_id
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.account_code IS DISTINCT FROM acc.code THEN
      RAISE EXCEPTION 'journal line account_code % does not match account %', NEW.account_code, acc.code
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NOT acc.is_active THEN
      IF entry_rec.reverses_entry_id IS NOT NULL THEN
        SELECT EXISTS (
          SELECT 1
            FROM journal_entry_lines orig
           WHERE orig.tenant_id = NEW.tenant_id
             AND orig.company_id = NEW.company_id
             AND orig.journal_entry_id = entry_rec.reverses_entry_id
             AND (orig.account_id = NEW.account_id
                  OR (orig.account_id IS NULL AND orig.account_code = acc.code))
        ) INTO is_same_account_reversal;
      END IF;

      IF NOT is_same_account_reversal THEN
        RAISE EXCEPTION 'journal line account % must be active', NEW.account_id
          USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    END IF;
  END IF;

  -- Validação do centro de custo (alinhada a V6:136-154 + sincronismo de código + exceção de estorno)
  IF NEW.cost_center_id IS NOT NULL THEN
    SELECT code, branch_id, is_active, deleted_at
      INTO cc
      FROM cost_centers
     WHERE tenant_id = NEW.tenant_id
       AND company_id = NEW.company_id
       AND id = NEW.cost_center_id;

    IF NOT FOUND OR cc.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'cost center is not available in the journal entry scope'
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NOT cc.is_active THEN
      IF entry_rec.reverses_entry_id IS NOT NULL THEN
        SELECT EXISTS (
          SELECT 1
            FROM journal_entry_lines orig
           WHERE orig.tenant_id = NEW.tenant_id
             AND orig.company_id = NEW.company_id
             AND orig.journal_entry_id = entry_rec.reverses_entry_id
             AND orig.cost_center_id = NEW.cost_center_id
        ) INTO is_same_cc_reversal;
      END IF;

      IF NOT is_same_cc_reversal THEN
        RAISE EXCEPTION 'cost center is not active in the journal entry scope'
          USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    END IF;

    IF cc.branch_id IS NOT NULL AND cc.branch_id IS DISTINCT FROM entry_rec.branch_id THEN
      RAISE EXCEPTION 'cost center branch differs from journal entry branch'
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.cost_center_code IS DISTINCT FROM cc.code THEN
      RAISE EXCEPTION 'journal line cost_center_code % does not match cost center %', NEW.cost_center_code, cc.code
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER journal_entry_lines_account_guard
  BEFORE INSERT OR UPDATE OR DELETE ON journal_entry_lines
  FOR EACH ROW EXECUTE FUNCTION app.guard_journal_line_references_and_period();

-- 5. RLS e Privilégios Mínimos para clarity_app
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY accounts_select ON accounts FOR SELECT TO PUBLIC
  USING (tenant_id = app.current_tenant_id() AND app.can_access_catalog(company_id, NULL));
CREATE POLICY accounts_insert ON accounts FOR INSERT TO PUBLIC
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id));
CREATE POLICY accounts_update ON accounts FOR UPDATE TO PUBLIC
  USING (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id));

ALTER TABLE accounting_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounting_periods FORCE ROW LEVEL SECURITY;
CREATE POLICY accounting_periods_select ON accounting_periods FOR SELECT TO PUBLIC
  USING (tenant_id = app.current_tenant_id() AND app.can_access_catalog(company_id, NULL));
CREATE POLICY accounting_periods_insert ON accounting_periods FOR INSERT TO PUBLIC
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id));
CREATE POLICY accounting_periods_update ON accounting_periods FOR UPDATE TO PUBLIC
  USING (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id));

GRANT USAGE ON TYPE
  account_type,
  account_normal_side,
  dre_group,
  accounting_period_status
TO clarity_app;

-- Hardening explícito contra V1 ALTER DEFAULT PRIVILEGES (que concede DELETE automaticamente a clarity_app):
REVOKE DELETE ON accounts FROM clarity_app;
GRANT SELECT, INSERT, UPDATE ON accounts TO clarity_app;
REVOKE DELETE ON accounting_periods FROM clarity_app;
GRANT SELECT, INSERT, UPDATE ON accounting_periods TO clarity_app;
-- Privilégio mínimo: não conceder GRANT EXECUTE amplo em app.* (triggers executam sem EXECUTE direto de clarity_app).
```

---

## 4. Integração Contábil Automática (`CLZ-021`) — Financeiro & Conciliação $\rightarrow$ Diário

A integração automática da Task `CLZ-021` conecta eventos financeiros e de conciliação bancária ao motor de partidas dobradas de `CLZ-020` **sem criar tabelas paralelas de diário** e preservando 100% de retrocompatibilidade para empresas que ainda não configuraram o plano de contas:

### 4.1. Ativação Parametrizável, Segurança e *Opt-In* Seguro
- A configuração por empresa reside em `accounting_posting_settings` (criada em `V11__accounting_posting_rules.sql`), exposta via `GET/PUT /api/v1/accounting/posting-settings`.
  - Leitura (`GET`): `accounting.read` (RLS `app.can_access_catalog(company_id, NULL)`).
  - Escrita (`PUT`): `accounting.write` (expandido de `accounting.manage`, *fail-closed*) **+** guard explícito `TenantContextHolder.requireCompanyScope()` (`403 FORBIDDEN` para escopo `BRANCH`, evitando `SQLSTATE 42501` na RLS `app.can_access_company(company_id)`), `Idempotency-Key` + `Idempotency-Replayed` e `AuditTrailService`.
- Quando `auto_posting_enabled = false` (ou registro ausente), novas criações/baixas em `FinancialRecordService` / `BankReconciliationService` executam normalmente sem exigir mapeamento contábil.
- Quando `auto_posting_enabled = true`, toda operação financeira/bancária elegível gera o lançamento contábil **na mesma transação `RlsTransactionExecutor`** (atomicidade total: se o período estiver `CLOSED` ou faltar conta analítica mapeada, toda a operação sofre rollback com `409 ACCOUNTING_PERIOD_CLOSED` ou `422 ACCOUNTING_MAPPING_INCOMPLETE`).

### 4.2. Regras Determinísticas de Partidas Dobradas, Desconto 100% e Propagação de Centro de Custo
- **Idempotência de origem:** Índice parcial único `journal_entries_unique_source_uq` sobre `(tenant_id, company_id, source_type, source_id) WHERE source_type IS NOT NULL AND source_id IS NOT NULL AND source_type <> 'REVERSAL'`. Qualquer `DuplicateKeyException` nesse índice DEVE ser mapeada para **`409 JOURNAL_ENTRY_SOURCE_CONFLICT`** (nunca HTTP `500`).
- **Propagação de Centro de Custo:** Sempre que `payables.cost_center_id` ou `receivables.cost_center_id` estiver preenchido no título de origem, as linhas contábeis de resultado (`financial_categories.accounting_account_id`) DEVEM propagar `cost_center_id` e `cost_center_code` (respeitando a trigger `journal_entry_lines_account_guard` de `V10`).
- **Datas contábeis canônicas (`America/Manaus`):**
  - Provisionamento `ACCRUAL` (`PAYABLE`/`RECEIVABLE`): `entry_date = COALESCE(issue_date, due_date)` (pois `issue_date` é nullable em `V1:219,265`).
  - Baixa (`PAYMENT`/`RECEIPT`): `entry_date = (occurred_at AT TIME ZONE 'America/Manaus')::date`.
  - Estorno de baixa (`payment_reversals`/`receipt_reversals`): `reversalDate = (reversal.occurred_at AT TIME ZONE 'America/Manaus')::date`.
  - Cancelamento de título provisionado em `ACCRUAL`: `reversalDate = LocalDate.now(clock.withZone(ZoneId.of("America/Manaus")))` (`today_manaus`).
- **Regra de `cash_amount = 0.0000` (desconto 100% — `V5:213,293`):** Como `payments.cash_amount >= 0` e `receipts.cash_amount >= 0`, a linha contábil de Caixa/Banco (`financial_accounts.accounting_account_id`) DEVE ser emitida **somente se `cash_amount > 0`**, garantindo que nenhuma linha com `0.0000` seja inserida (o que violaria `V1 journal_entry_lines_one_side_only`).
- **Regra de decisão Caixa vs Competência na baixa (à prova de troca `CASH <-> ACCRUAL`):**
  - Na liquidação (`PAYMENT`/`RECEIPT`), o motor verifica se **existe lançamento `POSTED` de provisionamento** para o título (`source_type = 'PAYABLE'|'RECEIVABLE'`, `source_id = record.id`):
    - Se existir provisionamento `POSTED`: a contrapartida do `principal_amount` usa a conta de controle (`payables_control_account_id` / `receivables_control_account_id`), **sem** propagar centro de custo para conta patrimonial de controle.
    - Se **não** existir provisionamento `POSTED` (título criado em regime `CASH` ou antes da ativação de `auto_posting_enabled`, mesmo após troca posterior para `ACCRUAL`): a contrapartida do `principal_amount` usa `financial_categories.accounting_account_id` (com propagação de `cost_center_id`/`cost_center_code`), evitando saldo órfão na conta de controle.
- **Partidas por evento:**
  - **Provisionamento `ACCRUAL` (`auto_posting_enabled = true AND regime = 'ACCRUAL'`):**
    - `PAYABLE` (`source_type = 'PAYABLE'`, `source_id = payable.id`): `D` Despesa/Custo (`category.accounting_account_id`, com `cost_center_id`) / `C` Fornecedores a Pagar (`payables_control_account_id`), valor `amount`.
    - `RECEIVABLE` (`source_type = 'RECEIVABLE'`, `source_id = receivable.id`): `D` Clientes a Receber (`receivables_control_account_id`) / `C` Receita (`category.accounting_account_id`, com `cost_center_id`), valor `amount`.
  - **Liquidação `PAYMENT` (`source_type = 'PAYMENT'`, `source_id = payment.id`, `branch_id = payment.branch_id`):**
    - `D` Conta de Controle (`payables_control_account_id` se provisionado) **ou** Despesa/Custo (`category.accounting_account_id`, com `cost_center_id`), valor `principal_amount` (`> 0`);
    - `D` Despesa Financeira (`interest_expense_account_id`), valor `interest_amount + fine_amount`, **somente se `> 0`**;
    - `C` Desconto Obtido (`discount_received_account_id`), valor `discount_amount`, **somente se `> 0`**;
    - `C` Caixa/Banco (`financial_accounts.accounting_account_id`), valor `cash_amount`, **somente se `cash_amount > 0`**.
  - **Liquidação `RECEIPT` (`source_type = 'RECEIPT'`, `source_id = receipt.id`, `branch_id = receipt.branch_id`):**
    - `D` Caixa/Banco (`financial_accounts.accounting_account_id`), valor `cash_amount`, **somente se `cash_amount > 0`**;
    - `D` Desconto Concedido (`discount_granted_account_id`), valor `discount_amount`, **somente se `> 0`**;
    - `C` Conta de Controle (`receivables_control_account_id` se provisionado) **ou** Receita (`category.accounting_account_id`, com `cost_center_id`), valor `principal_amount` (`> 0`);
    - `C` Receita Financeira (`interest_revenue_account_id`), valor `interest_amount + fine_amount`, **somente se `> 0`**.
  - **Conciliação Bancária (`POST /api/v1/reconciliations/match`):** Como o pareamento 1:1 já cria atomicamente o `payments`/`receipts` subjacente, a contabilização dispara sobre o `PAYMENT`/`RECEIPT` criado (evitando duplicidade).

### 4.3. Ciclo de Vida de Estornos e Cancelamentos (Zero Lançamento Órfão)
- **No-op seguro sem lançamento prévio:** Ao estornar uma baixa (`payment_reversals`/`receipt_reversals`), cancelar um título ou desfazer uma conciliação (`bank_reconciliation_reversals`), se **não existir** lançamento `POSTED` vinculado a `(tenant_id, company_id, source_type, source_id)` (ex.: evento anterior à ativação ou cancelamento de título sem provisionamento em regime `CASH`), a integração conclui como **no-op seguro** (jamais lança `404 JOURNAL_ENTRY_NOT_FOUND`).
- **Estorno obrigatório mesmo com `auto_posting_enabled = false`:** Se **já existir** um lançamento `POSTED` vinculado a `(tenant_id, company_id, source_type, source_id)`, o estorno/cancelamento financeiro **DEVE sempre estornar o lançamento contábil via `reverses_entry_id`**, independentemente de `auto_posting_enabled` ter sido desligado posteriormente (garantindo que nunca restem lançamentos contábeis órfãos).
- O estorno adquire o `pg_advisory_xact_lock` da competência de `reversalDate`, cria o lançamento inverso (`reverses_entry_id = original.id`, `branch_id = original.branch_id`, `source_type = 'REVERSAL'`, `source_id = original.id`, beneficiando-se da exceção controlada para conta/centro de custo inativado após postagem), efetiva-o (`POSTED`) e transita o original (`POSTED -> REVERSED`) na mesma transação. Se o período de `reversalDate` estiver `CLOSED`, toda a operação sofre rollback com `409 ACCOUNTING_PERIOD_CLOSED`.

### 4.4. Especificação Exata da Migration `V11__accounting_posting_rules.sql`

> [!IMPORTANT]
> DDL fechada para `CLZ-021` em `backend/src/main/resources/db/migration/V11__accounting_posting_rules.sql`. Não altera migrations `V1`–`V10`.

```sql
-- Phase 4 / EPIC-07 (CLZ-021 & CLZ-022): Auto-posting settings, catalog-to-account links,
-- source-idempotency index and reporting support indexes (zero parallel journal tables).

CREATE TYPE accounting_posting_regime AS ENUM ('CASH', 'ACCRUAL');

-- 1. Vínculo opcional de conta contábil analítica nos catálogos financeiros existentes (V5)
ALTER TABLE financial_categories
  ADD COLUMN accounting_account_id uuid;

ALTER TABLE financial_categories
  ADD CONSTRAINT financial_categories_accounting_account_fk
    FOREIGN KEY (tenant_id, company_id, accounting_account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT;

CREATE INDEX financial_categories_accounting_account_idx
  ON financial_categories (tenant_id, company_id, accounting_account_id)
  WHERE accounting_account_id IS NOT NULL;

ALTER TABLE financial_accounts
  ADD COLUMN accounting_account_id uuid;

ALTER TABLE financial_accounts
  ADD CONSTRAINT financial_accounts_accounting_account_fk
    FOREIGN KEY (tenant_id, company_id, accounting_account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT;

CREATE INDEX financial_accounts_accounting_account_idx
  ON financial_accounts (tenant_id, company_id, accounting_account_id)
  WHERE accounting_account_id IS NOT NULL;

-- 2. Configuração de contabilização automática por empresa (accounting_posting_settings)
CREATE TABLE accounting_posting_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  auto_posting_enabled boolean NOT NULL DEFAULT false,
  regime accounting_posting_regime NOT NULL DEFAULT 'CASH',
  payables_control_account_id uuid,
  receivables_control_account_id uuid,
  interest_expense_account_id uuid,
  interest_revenue_account_id uuid,
  discount_received_account_id uuid,
  discount_granted_account_id uuid,
  created_by_id uuid NOT NULL,
  updated_by_id uuid,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT accounting_posting_settings_tenant_fk FOREIGN KEY (tenant_id)
    REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_company_fk FOREIGN KEY (tenant_id, company_id)
    REFERENCES companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_tenant_company_key UNIQUE (tenant_id, company_id),
  CONSTRAINT accounting_posting_settings_payables_ctrl_fk FOREIGN KEY (tenant_id, company_id, payables_control_account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_receivables_ctrl_fk FOREIGN KEY (tenant_id, company_id, receivables_control_account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_interest_exp_fk FOREIGN KEY (tenant_id, company_id, interest_expense_account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_interest_rev_fk FOREIGN KEY (tenant_id, company_id, interest_revenue_account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_discount_rec_fk FOREIGN KEY (tenant_id, company_id, discount_received_account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_discount_gra_fk FOREIGN KEY (tenant_id, company_id, discount_granted_account_id)
    REFERENCES accounts(tenant_id, company_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_created_by_fk FOREIGN KEY (tenant_id, created_by_id)
    REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_updated_by_fk FOREIGN KEY (tenant_id, updated_by_id)
    REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT accounting_posting_settings_accrual_required CHECK (
    NOT (auto_posting_enabled AND regime = 'ACCRUAL')
    OR (payables_control_account_id IS NOT NULL AND receivables_control_account_id IS NOT NULL)
  )
);

CREATE TRIGGER accounting_posting_settings_set_updated_at
  BEFORE UPDATE ON accounting_posting_settings
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- 3. Guards de conta analítica ativa em catálogos e configurações contábeis
CREATE OR REPLACE FUNCTION app.assert_posting_account_active(
  p_tenant_id uuid,
  p_company_id uuid,
  p_account_id uuid,
  p_field_name text
)
RETURNS void
LANGUAGE plpgsql
AS $function$
DECLARE
  acc record;
BEGIN
  IF p_account_id IS NULL THEN
    RETURN;
  END IF;

  SELECT is_posting, is_active, deleted_at
    INTO acc
    FROM accounts
   WHERE tenant_id = p_tenant_id
     AND company_id = p_company_id
     AND id = p_account_id;

  IF NOT FOUND OR acc.deleted_at IS NOT NULL OR NOT acc.is_active THEN
    RAISE EXCEPTION '% must reference an active accounting account in company scope', p_field_name
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NOT acc.is_posting THEN
    RAISE EXCEPTION '% must reference an analytical (is_posting = true) accounting account', p_field_name
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
END
$function$;

CREATE OR REPLACE FUNCTION app.guard_catalog_accounting_account()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.accounting_account_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.accounting_account_id IS DISTINCT FROM OLD.accounting_account_id) THEN
    PERFORM app.assert_posting_account_active(
      NEW.tenant_id,
      NEW.company_id,
      NEW.accounting_account_id,
      'accounting_account_id'
    );
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER financial_categories_accounting_account_guard
  BEFORE INSERT OR UPDATE OF accounting_account_id ON financial_categories
  FOR EACH ROW EXECUTE FUNCTION app.guard_catalog_accounting_account();

CREATE TRIGGER financial_accounts_accounting_account_guard
  BEFORE INSERT OR UPDATE OF accounting_account_id ON financial_accounts
  FOR EACH ROW EXECUTE FUNCTION app.guard_catalog_accounting_account();

CREATE OR REPLACE FUNCTION app.guard_accounting_posting_settings()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.company_id IS DISTINCT FROM OLD.company_id
  ) THEN
    RAISE EXCEPTION 'accounting posting settings identity and company ownership are immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.payables_control_account_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.auto_posting_enabled OR NEW.payables_control_account_id IS DISTINCT FROM OLD.payables_control_account_id) THEN
    PERFORM app.assert_posting_account_active(NEW.tenant_id, NEW.company_id, NEW.payables_control_account_id, 'payables_control_account_id');
  END IF;
  IF NEW.receivables_control_account_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.auto_posting_enabled OR NEW.receivables_control_account_id IS DISTINCT FROM OLD.receivables_control_account_id) THEN
    PERFORM app.assert_posting_account_active(NEW.tenant_id, NEW.company_id, NEW.receivables_control_account_id, 'receivables_control_account_id');
  END IF;
  IF NEW.interest_expense_account_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.auto_posting_enabled OR NEW.interest_expense_account_id IS DISTINCT FROM OLD.interest_expense_account_id) THEN
    PERFORM app.assert_posting_account_active(NEW.tenant_id, NEW.company_id, NEW.interest_expense_account_id, 'interest_expense_account_id');
  END IF;
  IF NEW.interest_revenue_account_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.auto_posting_enabled OR NEW.interest_revenue_account_id IS DISTINCT FROM OLD.interest_revenue_account_id) THEN
    PERFORM app.assert_posting_account_active(NEW.tenant_id, NEW.company_id, NEW.interest_revenue_account_id, 'interest_revenue_account_id');
  END IF;
  IF NEW.discount_received_account_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.auto_posting_enabled OR NEW.discount_received_account_id IS DISTINCT FROM OLD.discount_received_account_id) THEN
    PERFORM app.assert_posting_account_active(NEW.tenant_id, NEW.company_id, NEW.discount_received_account_id, 'discount_received_account_id');
  END IF;
  IF NEW.discount_granted_account_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.auto_posting_enabled OR NEW.discount_granted_account_id IS DISTINCT FROM OLD.discount_granted_account_id) THEN
    PERFORM app.assert_posting_account_active(NEW.tenant_id, NEW.company_id, NEW.discount_granted_account_id, 'discount_granted_account_id');
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER accounting_posting_settings_accounts_guard
  BEFORE INSERT OR UPDATE ON accounting_posting_settings
  FOR EACH ROW EXECUTE FUNCTION app.guard_accounting_posting_settings();

-- 4. Índice de idempotência de origem (CLZ-021) e índices de suporte aos relatórios (CLZ-022)
CREATE UNIQUE INDEX journal_entries_unique_source_uq
  ON journal_entries (tenant_id, company_id, source_type, source_id)
  WHERE source_type IS NOT NULL AND source_id IS NOT NULL AND source_type <> 'REVERSAL';

CREATE INDEX journal_entries_posted_date_branch_idx
  ON journal_entries (tenant_id, company_id, entry_date, branch_id, id)
  WHERE status IN ('POSTED', 'REVERSED');

CREATE INDEX journal_entry_lines_entry_account_idx
  ON journal_entry_lines (tenant_id, company_id, journal_entry_id, account_id, line_number);

-- 5. RLS e privilégios mínimos (hardening explícito contra V1 ALTER DEFAULT PRIVILEGES)
ALTER TABLE accounting_posting_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounting_posting_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY accounting_posting_settings_select ON accounting_posting_settings FOR SELECT TO PUBLIC
  USING (tenant_id = app.current_tenant_id() AND app.can_access_catalog(company_id, NULL));
CREATE POLICY accounting_posting_settings_insert ON accounting_posting_settings FOR INSERT TO PUBLIC
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id));
CREATE POLICY accounting_posting_settings_update ON accounting_posting_settings FOR UPDATE TO PUBLIC
  USING (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_access_company(company_id));

GRANT USAGE ON TYPE accounting_posting_regime TO clarity_app;
REVOKE DELETE ON accounting_posting_settings FROM clarity_app;
GRANT SELECT, INSERT, UPDATE ON accounting_posting_settings TO clarity_app;
-- Privilégio mínimo: não conceder GRANT EXECUTE amplo em app.*.
```

---

## 5. Consequências

- **Positivas:**
  - Alinhamento 100% verificado contra `V1__init.sql`, `V2__identity_bootstrap_and_branch_rls.sql` e `V6__phase_two_hardening.sql`: reutiliza `journal_entries` e `journal_entry_lines` sem criar tabelas paralelas (`journal_lines` e `chart_of_accounts` ficam definitivamente banidas).
  - Fechamento de período blindado em 3 camadas: advisory lock compartilhado contra corrida TOCTOU, validação na aplicação Java e triggers `BEFORE INSERT OR UPDATE OR DELETE` em `journal_entries`, `journal_entry_lines` e `accounting_periods`.
  - Estornos continuam operacionais mesmo após inativação posterior da conta ou centro de custo, sem abrir brecha para novos lançamentos em contas inativas.
  - Elimina o erro clássico de exclusão de lançamentos `REVERSED` nos relatórios derivados e fixa a fórmula exata de sinais da DRE por `dre_group`.
- **Negativas / Trade-offs:**
  - A criação com postagem imediata e o estorno exigem adquirir o advisory lock do período e executar comandos SQL sequenciais na mesma transação `RlsTransactionExecutor` para satisfazer as triggers `journal_entry_lines_guard` e `journal_entries_immutability_guard` herdadas de `V1__init.sql`.
