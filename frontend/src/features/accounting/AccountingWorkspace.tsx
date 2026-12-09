import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  canManageAccountingPeriods,
  canManageCompanyCatalogs,
  canReadAccounting,
  canWriteAccounting,
} from "@/features/auth/permissions";
import { useApplicationContext } from "@/features/context-selector/ApplicationContext";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { formatInstantManausPtBr, formatLocalDatePtBr, todayManausIsoDate } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { formatMoneyPtBr } from "@/shared/utils/money";
import { AccountingReportsPanel } from "./components/AccountingReportsPanel";
import { CreateAccountingAccountModal } from "./components/CreateAccountingAccountModal";
import { CreateJournalEntryModal } from "./components/CreateJournalEntryModal";
import { JournalEntryDetailDrawer } from "./components/JournalEntryDetailDrawer";
import { PostingSettingsPanel } from "./components/PostingSettingsPanel";
import { ReopenPeriodModal } from "./components/ReopenPeriodModal";
import type {
  AccountingAccountType,
  AccountingContextKey,
  AccountingPeriodStatus,
  JournalEntryStatus,
} from "./types";
import {
  useAccountingAccounts,
  useAccountingPeriods,
  useCloseAccountingPeriod,
  useJournalEntries,
} from "./use-accounting-queries";

type AccountingSubTab = "accounts" | "entries" | "periods" | "settings" | "reports";

const ACCOUNT_TYPE_LABELS: Record<AccountingAccountType, string> = {
  ASSET: "Ativo",
  LIABILITY: "Passivo",
  EQUITY: "Patrimônio Líquido",
  REVENUE: "Receita",
  COST: "Custo",
  EXPENSE: "Despesa",
};

const ENTRY_STATUS_LABELS: Record<JournalEntryStatus, string> = {
  DRAFT: "Rascunho",
  POSTED: "Postado",
  REVERSED: "Estornado",
};

const PERIOD_STATUS_LABELS: Record<AccountingPeriodStatus, string> = {
  OPEN: "Aberto",
  CLOSED: "Fechado",
  REOPENED: "Reaberto",
};

export function AccountingWorkspace() {
  const { identity } = useApplicationContext();

  const context: AccountingContextKey | null = useMemo(() => {
    if (!identity) return null;
    return {
      tenantId: identity.activeContext.tenantId,
      companyId: identity.activeContext.companyId,
      branchId: identity.activeContext.branchId,
    };
  }, [identity]);

  const permissions = identity?.activeContext.permissions ?? [];
  const canManageCompanyScope = identity ? canManageCompanyCatalogs(identity.activeContext) : false;
  const requiresBranchSelection = Boolean(identity && !canManageCompanyScope && !identity.activeContext.branchId);

  const canRead = canReadAccounting(permissions);
  const canWrite = canWriteAccounting(permissions);
  const canManagePeriods = canManageAccountingPeriods(permissions);
  const canMutateCompanyLevel = canManageCompanyScope;
  const isReadOnly = canRead && !canWrite && !(canManagePeriods && canMutateCompanyLevel);

  const [subTab, setSubTab] = useState<AccountingSubTab>("accounts");
  const [accountTypeFilter, setAccountTypeFilter] = useState<AccountingAccountType | "">("");
  const [accountsCursor, setAccountsCursor] = useState<string | null>(null);
  const [accountsHistory, setAccountsHistory] = useState<string[]>([]);

  const [entryStatusFilter, setEntryStatusFilter] = useState<JournalEntryStatus | "">("");
  const [entriesCursor, setEntriesCursor] = useState<string | null>(null);
  const [entriesHistory, setEntriesHistory] = useState<string[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  const [periodStatusFilter, setPeriodStatusFilter] = useState<AccountingPeriodStatus | "">("");
  const todayParts = todayManausIsoDate().split("-");
  const [closeYear, setCloseYear] = useState(Number(todayParts[0]) || 2026);
  const [closeMonth, setCloseMonth] = useState(Number(todayParts[1]) || 12);
  const [closeKey, setCloseKey] = useState(() => createIdempotencyKey("acc-close"));
  const [closeValidationError, setCloseValidationError] = useState<string | null>(null);

  const [createAccountOpen, setCreateAccountOpen] = useState(false);
  const [createEntryOpen, setCreateEntryOpen] = useState(false);
  const [reopenTarget, setReopenTarget] = useState<{ year: number; month: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const closePeriodMutation = useCloseAccountingPeriod(
    context ?? { tenantId: "", companyId: "", branchId: null },
  );
  const resetCloseMutationRef = useRef(() => {});
  resetCloseMutationRef.current = () => closePeriodMutation.reset();
  const activeContextRef = useRef(context);
  activeContextRef.current = context;

  // Reseta estado local ao trocar empresa ou unidade (ADR-007)
  useEffect(() => {
    resetCloseMutationRef.current();
    setAccountsCursor(null);
    setAccountsHistory([]);
    setEntriesCursor(null);
    setEntriesHistory([]);
    setSelectedEntryId(null);
    setCreateAccountOpen(false);
    setCreateEntryOpen(false);
    setReopenTarget(null);
    setNotice(null);
    setCloseValidationError(null);
    setCloseKey(createIdempotencyKey("acc-close"));
  }, [context?.tenantId, context?.companyId, context?.branchId]);

  const enabled = canRead && !requiresBranchSelection;

  const accountsQuery = useAccountingAccounts(
    context,
    { accountType: accountTypeFilter, cursor: accountsCursor },
    enabled,
  );
  const postingAccountsQuery = useAccountingAccounts(
    context,
    { isPosting: true, limit: 100 },
    enabled &&
      (createEntryOpen || subTab === "settings" || subTab === "reports"),
  );
  const syntheticAccountsQuery = useAccountingAccounts(
    context,
    { isPosting: false, limit: 100 },
    enabled && createAccountOpen,
  );
  const entriesQuery = useJournalEntries(
    context,
    { status: entryStatusFilter, cursor: entriesCursor },
    enabled,
  );
  const periodsQuery = useAccountingPeriods(
    context,
    { status: periodStatusFilter },
    enabled,
  );

  if (!context) return null;

  if (requiresBranchSelection) {
    return (
      <section role="status" className="clz-card">
        <h2 className="serif-heading">Selecione uma unidade autorizada</h2>
        <p>
          Seu vínculo atual possui acesso restrito por unidade. Escolha uma filial no seletor
          superior para consultar e operar a contabilidade.
        </p>
      </section>
    );
  }

  if (!canRead) {
    return (
      <section role="alert" className="clz-card">
        <h2 className="serif-heading">Acesso contábil restrito</h2>
        <p>
          Seu vínculo atual ({identity?.activeContext.roleCode}) não possui a permissão{" "}
          <code>accounting.read</code> para visualizar o módulo contábil.
        </p>
      </section>
    );
  }

  const accounts = accountsQuery.data?.items ?? [];
  const entries = entriesQuery.data?.items ?? [];
  const periods = periodsQuery.data?.items ?? [];

  async function handleClosePeriod(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setCloseValidationError(null);

    if (!Number.isInteger(closeYear) || closeYear < 2000 || closeYear > 2100) {
      setCloseValidationError("Informe um ano válido entre 2000 e 2100.");
      return;
    }
    if (!Number.isInteger(closeMonth) || closeMonth < 1 || closeMonth > 12) {
      setCloseValidationError("Informe um mês válido entre 1 e 12.");
      return;
    }

    const snapshot = { ...context! };
    try {
      await closePeriodMutation.mutateAsync({
        year: closeYear,
        month: closeMonth,
        idempotencyKey: closeKey,
        payload: {},
      });
      const current = activeContextRef.current;
      if (
        !current ||
        current.tenantId !== snapshot.tenantId ||
        current.companyId !== snapshot.companyId ||
        current.branchId !== snapshot.branchId
      ) {
        return;
      }
      setCloseKey(createIdempotencyKey("acc-close"));
      setNotice(
        `Competência ${String(closeMonth).padStart(2, "0")}/${closeYear} fechada com sucesso.`,
      );
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-workspace">
      <div className="clz-workspace-header">
        <div>
          <h1 className="serif-heading" style={{ margin: 0 }}>
            Contabilidade (Partidas Dobradas)
          </h1>
          <p className="clz-muted" style={{ margin: "0.25rem 0 0" }}>
            Plano de Contas, Diário e Períodos Fiscais • Contexto:{" "}
            {identity?.activeContext.companyTradeName}
            {identity?.activeContext.branchName ? ` / ${identity.activeContext.branchName}` : ""}
          </p>
        </div>

        <div className="clz-action-bar">
          {canWrite && canManageCompanyScope ? (
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              onClick={() => {
                setNotice(null);
                setCreateAccountOpen(true);
              }}
            >
              Nova conta contábil
            </button>
          ) : null}

          {canWrite ? (
            <button
              type="button"
              className="clz-btn clz-btn-primary"
              onClick={() => {
                setNotice(null);
                setCreateEntryOpen(true);
              }}
            >
              Novo lançamento
            </button>
          ) : null}
        </div>
      </div>

      {isReadOnly ? (
        <div role="status" className="clz-alert clz-alert-info">
          <strong>Modo somente leitura:</strong> seu papel atual permite consultar o Plano de
          Contas, lançamentos e períodos, sem permissões de escrita.
        </div>
      ) : null}

      {notice ? (
        <div role="status" className="clz-alert clz-alert-success">
          {notice}
        </div>
      ) : null}

      <ProblemAlert
        error={
          accountsQuery.error ??
          entriesQuery.error ??
          periodsQuery.error ??
          closePeriodMutation.error
        }
      />

      <div className="clz-tabs" role="tablist" aria-label="Visões contábeis">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "accounts"}
          className={`clz-tab ${subTab === "accounts" ? "is-active" : ""}`}
          onClick={() => setSubTab("accounts")}
        >
          Plano de Contas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "entries"}
          className={`clz-tab ${subTab === "entries" ? "is-active" : ""}`}
          onClick={() => setSubTab("entries")}
        >
          Lançamentos (Diário)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "periods"}
          className={`clz-tab ${subTab === "periods" ? "is-active" : ""}`}
          onClick={() => setSubTab("periods")}
        >
          Períodos Contábeis
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "settings"}
          className={`clz-tab ${subTab === "settings" ? "is-active" : ""}`}
          onClick={() => setSubTab("settings")}
        >
          Regras de Contabilização
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "reports"}
          className={`clz-tab ${subTab === "reports" ? "is-active" : ""}`}
          onClick={() => setSubTab("reports")}
        >
          Relatórios
        </button>
      </div>

      {subTab === "accounts" ? (
        <section className="clz-card" aria-label="Plano de Contas">
          <div className="clz-filter-bar">
            <label className="clz-field">
              <span>Tipo de conta</span>
              <select
                aria-label="Filtrar tipo de conta"
                value={accountTypeFilter}
                onChange={(e) => {
                  setAccountTypeFilter(e.target.value as AccountingAccountType | "");
                  setAccountsCursor(null);
                  setAccountsHistory([]);
                }}
              >
                <option value="">Todos</option>
                <option value="ASSET">Ativo</option>
                <option value="LIABILITY">Passivo</option>
                <option value="EQUITY">Patrimônio Líquido</option>
                <option value="REVENUE">Receita</option>
                <option value="COST">Custo</option>
                <option value="EXPENSE">Despesa</option>
              </select>
            </label>
          </div>

          {accountsQuery.isLoading ? (
            <p>Carregando plano de contas...</p>
          ) : accounts.length === 0 ? (
            <p className="clz-muted">Nenhuma conta contábil encontrada.</p>
          ) : (
            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Nome</th>
                    <th>Tipo</th>
                    <th>Natureza</th>
                    <th>Classificação</th>
                    <th>Grupo DRE</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((acc) => (
                    <tr key={acc.id}>
                      <td>
                        <strong>{acc.code}</strong>
                      </td>
                      <td>{acc.name}</td>
                      <td>{ACCOUNT_TYPE_LABELS[acc.accountType] ?? acc.accountType}</td>
                      <td>{acc.normalSide === "DEBIT" ? "Devedora" : "Credora"}</td>
                      <td>{acc.isPosting ? "Analítica" : "Sintética"}</td>
                      <td>{acc.dreGroup ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="clz-pagination">
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={accountsHistory.length === 0 || accountsQuery.isFetching}
              onClick={() => {
                const prev = accountsHistory[accountsHistory.length - 1];
                setAccountsHistory((h) => h.slice(0, -1));
                setAccountsCursor(prev || null);
              }}
            >
              Página anterior
            </button>
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={!accountsQuery.data?.pageInfo.hasNextPage || accountsQuery.isFetching}
              onClick={() => {
                const next = accountsQuery.data?.pageInfo.nextCursor;
                if (!next) return;
                setAccountsHistory((h) => [...h, accountsCursor ?? ""]);
                setAccountsCursor(next);
              }}
            >
              Próxima página
            </button>
          </div>
        </section>
      ) : null}

      {subTab === "entries" ? (
        <section className="clz-card" aria-label="Lançamentos contábeis">
          <div className="clz-filter-bar">
            <label className="clz-field">
              <span>Status</span>
              <select
                aria-label="Filtrar status do lançamento"
                value={entryStatusFilter}
                onChange={(e) => {
                  setEntryStatusFilter(e.target.value as JournalEntryStatus | "");
                  setEntriesCursor(null);
                  setEntriesHistory([]);
                }}
              >
                <option value="">Todos</option>
                <option value="DRAFT">Rascunho (DRAFT)</option>
                <option value="POSTED">Postado (POSTED)</option>
                <option value="REVERSED">Estornado (REVERSED)</option>
              </select>
            </label>
          </div>

          {entriesQuery.isLoading ? (
            <p>Carregando lançamentos contábeis...</p>
          ) : entries.length === 0 ? (
            <p className="clz-muted">Nenhum lançamento encontrado.</p>
          ) : (
            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Número</th>
                    <th>Data</th>
                    <th>Descrição</th>
                    <th>Débito / Crédito</th>
                    <th>Status</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr
                      key={entry.id}
                      className={selectedEntryId === entry.id ? "is-selected" : undefined}
                    >
                      <td>
                        <strong>{entry.entryNumber}</strong>
                      </td>
                      <td>{formatLocalDatePtBr(entry.entryDate)}</td>
                      <td>{entry.description}</td>
                      <td>
                        {formatMoneyPtBr(entry.totalDebit)} / {formatMoneyPtBr(entry.totalCredit)}
                      </td>
                      <td>
                        <span className={`clz-badge clz-badge-${entry.status.toLowerCase()}`}>
                          {ENTRY_STATUS_LABELS[entry.status] ?? entry.status}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="clz-btn clz-btn-ghost"
                          onClick={() => setSelectedEntryId(entry.id)}
                        >
                          Detalhes
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="clz-pagination">
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={entriesHistory.length === 0 || entriesQuery.isFetching}
              onClick={() => {
                const prev = entriesHistory[entriesHistory.length - 1];
                setEntriesHistory((h) => h.slice(0, -1));
                setEntriesCursor(prev || null);
              }}
            >
              Página anterior
            </button>
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={!entriesQuery.data?.pageInfo.hasNextPage || entriesQuery.isFetching}
              onClick={() => {
                const next = entriesQuery.data?.pageInfo.nextCursor;
                if (!next) return;
                setEntriesHistory((h) => [...h, entriesCursor ?? ""]);
                setEntriesCursor(next);
              }}
            >
              Próxima página
            </button>
          </div>
        </section>
      ) : null}

      {subTab === "periods" ? (
        <section className="clz-card" aria-label="Períodos contábeis">
          {closeValidationError ? (
            <div role="alert" className="clz-alert clz-alert-error" style={{ marginBottom: "0.75rem" }}>
              {closeValidationError}
            </div>
          ) : null}
          {canManagePeriods && canManageCompanyScope ? (
            <form
              onSubmit={(e) => void handleClosePeriod(e)}
              className="clz-filter-bar"
              style={{ alignItems: "flex-end" }}
            >
              <label className="clz-field">
                <span>Ano</span>
                <input
                  type="number"
                  aria-label="Ano da competência"
                  min={2000}
                  max={2100}
                  required
                  value={closeYear}
                  onChange={(e) => {
                    setCloseYear(Number(e.target.value));
                    setCloseValidationError(null);
                    setCloseKey(createIdempotencyKey("acc-close"));
                  }}
                />
              </label>
              <label className="clz-field">
                <span>Mês</span>
                <input
                  type="number"
                  aria-label="Mês da competência"
                  min={1}
                  max={12}
                  required
                  value={closeMonth}
                  onChange={(e) => {
                    setCloseMonth(Number(e.target.value));
                    setCloseValidationError(null);
                    setCloseKey(createIdempotencyKey("acc-close"));
                  }}
                />
              </label>
              <button
                type="submit"
                className="clz-btn clz-btn-primary"
                disabled={closePeriodMutation.isPending}
              >
                {closePeriodMutation.isPending ? "Fechando..." : "Fechar competência"}
              </button>
            </form>
          ) : null}

          <div className="clz-filter-bar">
            <label className="clz-field">
              <span>Status do período</span>
              <select
                aria-label="Filtrar status do período"
                value={periodStatusFilter}
                onChange={(e) => setPeriodStatusFilter(e.target.value as AccountingPeriodStatus | "")}
              >
                <option value="">Todos</option>
                <option value="OPEN">Aberto</option>
                <option value="CLOSED">Fechado</option>
                <option value="REOPENED">Reaberto</option>
              </select>
            </label>
          </div>

          {periodsQuery.isLoading ? (
            <p>Carregando períodos contábeis...</p>
          ) : periods.length === 0 ? (
            <p className="clz-muted">Nenhum período fechado/reaberto registrado ainda.</p>
          ) : (
            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Competência</th>
                    <th>Status</th>
                    <th>Fechado em</th>
                    <th>Reaberto em / Motivo</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {periods.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>
                          {String(p.month).padStart(2, "0")}/{p.year}
                        </strong>
                      </td>
                      <td>
                        <span className={`clz-badge clz-badge-${p.status.toLowerCase()}`}>
                          {PERIOD_STATUS_LABELS[p.status] ?? p.status}
                        </span>
                      </td>
                      <td>{formatInstantManausPtBr(p.closedAt)}</td>
                      <td>
                        {p.reopenReason
                          ? `${formatInstantManausPtBr(p.reopenedAt)} — ${p.reopenReason}`
                          : "—"}
                      </td>
                      <td>
                        {canManagePeriods && canManageCompanyScope && p.status === "CLOSED" ? (
                          <button
                            type="button"
                            className="clz-btn clz-btn-danger"
                            onClick={() => setReopenTarget({ year: p.year, month: p.month })}
                          >
                            Reabrir
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {subTab === "settings" ? (
        <PostingSettingsPanel
          key={`${context.tenantId}:${context.companyId}:${context.branchId ?? ""}`}
          context={context}
          accounts={postingAccountsQuery.data?.items ?? accounts}
          canRead={enabled}
          canWriteCompany={canWrite && canManageCompanyScope}
          onSaved={(msg) => setNotice(msg)}
        />
      ) : null}

      {subTab === "reports" ? (
        <AccountingReportsPanel
          key={`${context.tenantId}:${context.companyId}:${context.branchId ?? ""}`}
          context={context}
          accounts={postingAccountsQuery.data?.items ?? accounts}
          enabled={enabled}
          onSelectEntry={(entryId) => setSelectedEntryId(entryId)}
        />
      ) : null}

      {selectedEntryId ? (
        <JournalEntryDetailDrawer
          context={context}
          entryId={selectedEntryId}
          canWrite={canWrite}
          onClose={() => setSelectedEntryId(null)}
          onMutated={(msg) => setNotice(msg)}
        />
      ) : null}

      {createAccountOpen ? (
        <CreateAccountingAccountModal
          context={context}
          existingAccounts={syntheticAccountsQuery.data?.items ?? accounts}
          onClose={() => setCreateAccountOpen(false)}
          onCreated={(msg) => setNotice(msg)}
        />
      ) : null}

      {createEntryOpen ? (
        <CreateJournalEntryModal
          context={context}
          accounts={postingAccountsQuery.data?.items ?? accounts}
          onClose={() => setCreateEntryOpen(false)}
          onCreated={(msg) => setNotice(msg)}
        />
      ) : null}

      {reopenTarget ? (
        <ReopenPeriodModal
          context={context}
          year={reopenTarget.year}
          month={reopenTarget.month}
          onClose={() => setReopenTarget(null)}
          onReopened={(msg) => setNotice(msg)}
        />
      ) : null}
    </div>
  );
}
