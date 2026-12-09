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
