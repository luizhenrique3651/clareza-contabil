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
DECLARE
  ym_key text;
BEGIN
  ym_key := NEW.year::text || '-' || lpad(NEW.month::text, 2, '0');
  PERFORM pg_advisory_xact_lock(
    hashtextextended('accounting_period:' || NEW.tenant_id::text || ':' || NEW.company_id::text || ':' || ym_key, 0)
  );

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
  old_ym text;
  new_ym text;
  period_status accounting_period_status;
  orig_entry record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    old_year := EXTRACT(YEAR FROM OLD.entry_date)::smallint;
    old_month := EXTRACT(MONTH FROM OLD.entry_date)::smallint;
    old_ym := old_year::text || '-' || lpad(old_month::text, 2, '0');
    PERFORM pg_advisory_xact_lock(
      hashtextextended('accounting_period:' || OLD.tenant_id::text || ':' || OLD.company_id::text || ':' || old_ym, 0)
    );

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

  new_year := EXTRACT(YEAR FROM NEW.entry_date)::smallint;
  new_month := EXTRACT(MONTH FROM NEW.entry_date)::smallint;
  new_ym := new_year::text || '-' || lpad(new_month::text, 2, '0');

  IF TG_OP = 'UPDATE' THEN
    old_year := EXTRACT(YEAR FROM OLD.entry_date)::smallint;
    old_month := EXTRACT(MONTH FROM OLD.entry_date)::smallint;
    old_ym := old_year::text || '-' || lpad(old_month::text, 2, '0');
    IF old_ym = new_ym THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended('accounting_period:' || NEW.tenant_id::text || ':' || NEW.company_id::text || ':' || new_ym, 0)
      );
    ELSE
      PERFORM pg_advisory_xact_lock(
        hashtextextended('accounting_period:' || NEW.tenant_id::text || ':' || NEW.company_id::text || ':' || LEAST(old_ym, new_ym), 0)
      );
      PERFORM pg_advisory_xact_lock(
        hashtextextended('accounting_period:' || NEW.tenant_id::text || ':' || NEW.company_id::text || ':' || GREATEST(old_ym, new_ym), 0)
      );
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(
      hashtextextended('accounting_period:' || NEW.tenant_id::text || ':' || NEW.company_id::text || ':' || new_ym, 0)
    );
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
