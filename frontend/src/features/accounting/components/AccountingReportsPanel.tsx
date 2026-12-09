import { useEffect, useMemo, useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { formatLocalDatePtBr, todayManausIsoDate } from "@/shared/utils/date";
import { formatMoneyPtBr } from "@/shared/utils/money";
import type { AccountingAccountView, AccountingContextKey } from "../types";
import {
  useDreReport,
  useGeneralLedgerReport,
  useTrialBalanceReport,
} from "../use-accounting-queries";

type ReportType = "trial-balance" | "general-ledger" | "dre";

interface AccountingReportsPanelProps {
  context: AccountingContextKey;
  accounts: AccountingAccountView[];
  enabled: boolean;
  onSelectEntry: (entryId: string) => void;
}

const DATA_SOURCE_LABELS: Record<string, string> = {
  ACCOUNTING_POSTED: "Dados contábeis reais (POSTED/REVERSED)",
  EMPTY_NO_POSTINGS: "Sem lançamentos efetivados no período",
};

function defaultMonthStart(todayIso: string): string {
  const [y, m] = todayIso.split("-");
  return `${y}-${m}-01`;
}

export function AccountingReportsPanel({
  context,
  accounts,
  enabled,
  onSelectEntry,
}: AccountingReportsPanelProps) {
  const today = todayManausIsoDate();
  const [reportType, setReportType] = useState<ReportType>("trial-balance");
  const [fromDate, setFromDate] = useState(() => defaultMonthStart(today));
  const [toDate, setToDate] = useState(today);
  const [includeZeroBalance, setIncludeZeroBalance] = useState(false);

  const postingAccounts = useMemo(
    () => accounts.filter((a) => a.isPosting && a.isActive),
    [accounts],
  );
  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [ledgerCursor, setLedgerCursor] = useState<string | null>(null);
  const [ledgerHistory, setLedgerHistory] = useState<string[]>([]);

  useEffect(() => {
    setLedgerCursor(null);
    setLedgerHistory([]);
    setLedgerAccountId("");
  }, [context.tenantId, context.companyId, context.branchId]);

  useEffect(() => {
    if (!ledgerAccountId && postingAccounts.length > 0) {
      setLedgerAccountId(postingAccounts[0].id);
    }
  }, [ledgerAccountId, postingAccounts]);

  const validLedgerAccountId = postingAccounts.some((a) => a.id === ledgerAccountId)
    ? ledgerAccountId
    : "";

  const dateRangeValid = Boolean(fromDate) && Boolean(toDate) && toDate >= fromDate;

  const trialBalanceQuery = useTrialBalanceReport(
    context,
    { fromDate, toDate, includeZeroBalance },
    enabled && dateRangeValid && reportType === "trial-balance",
  );
  const generalLedgerQuery = useGeneralLedgerReport(
    context,
    { accountId: validLedgerAccountId, fromDate, toDate, cursor: ledgerCursor },
    enabled && dateRangeValid && reportType === "general-ledger" && Boolean(validLedgerAccountId),
  );
  const dreQuery = useDreReport(
    context,
    { fromDate, toDate },
    enabled && dateRangeValid && reportType === "dre",
  );

  function handleDateChange(kind: "from" | "to", value: string) {
    if (kind === "from") setFromDate(value);
    else setToDate(value);
    setLedgerCursor(null);
    setLedgerHistory([]);
  }

  return (
    <section className="clz-card" aria-label="Relatórios contábeis derivados">
      <div className="clz-tabs" role="tablist" aria-label="Tipos de relatório contábil" style={{ marginBottom: "1rem" }}>
        <button
          type="button"
          role="tab"
          aria-selected={reportType === "trial-balance"}
          className={`clz-tab ${reportType === "trial-balance" ? "is-active" : ""}`}
          onClick={() => setReportType("trial-balance")}
        >
          Balancete de Verificação
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={reportType === "general-ledger"}
          className={`clz-tab ${reportType === "general-ledger" ? "is-active" : ""}`}
          onClick={() => setReportType("general-ledger")}
        >
          Razão Analítico
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={reportType === "dre"}
          className={`clz-tab ${reportType === "dre" ? "is-active" : ""}`}
          onClick={() => setReportType("dre")}
        >
          DRE (Demonstração do Resultado)
        </button>
      </div>

      <div className="clz-filter-bar" style={{ alignItems: "flex-end" }}>
        <label className="clz-field">
          <span>De</span>
          <input
            type="date"
            aria-label="Data inicial do relatório"
            value={fromDate}
            onChange={(e) => handleDateChange("from", e.target.value)}
          />
        </label>

        <label className="clz-field">
          <span>Até</span>
          <input
            type="date"
            aria-label="Data final do relatório"
            value={toDate}
            onChange={(e) => handleDateChange("to", e.target.value)}
          />
        </label>

        {reportType === "trial-balance" ? (
          <label style={{ display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.9rem" }}>
            <input
              type="checkbox"
              aria-label="Incluir contas com saldo zero"
              checked={includeZeroBalance}
              onChange={(e) => setIncludeZeroBalance(e.target.checked)}
            />
            Incluir saldo zero
          </label>
        ) : null}

        {reportType === "general-ledger" ? (
          <label className="clz-field" style={{ minWidth: "260px" }}>
            <span>Conta analítica</span>
            <select
              aria-label="Conta analítica do Razão"
              value={ledgerAccountId}
              onChange={(e) => {
                setLedgerAccountId(e.target.value);
                setLedgerCursor(null);
                setLedgerHistory([]);
              }}
            >
              <option value="">Selecione uma conta...</option>
              {postingAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.code} — {acc.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {!dateRangeValid ? (
        <div role="alert" className="clz-alert clz-alert-error">
          A data final deve ser igual ou posterior à data inicial.
        </div>
      ) : null}

      <ProblemAlert
        error={
          reportType === "trial-balance"
            ? trialBalanceQuery.error
            : reportType === "general-ledger"
              ? generalLedgerQuery.error
              : dreQuery.error
        }
      />

      {reportType === "trial-balance" && dateRangeValid ? (
        trialBalanceQuery.isLoading ? (
          <p>Calculando Balancete de Verificação...</p>
        ) : trialBalanceQuery.data ? (
          <div className="clz-workspace">
            <div className="clz-action-bar">
              <span className="clz-badge">
                {DATA_SOURCE_LABELS[trialBalanceQuery.data.dataSource] ??
                  trialBalanceQuery.data.dataSource}
              </span>
              <span
                className={`clz-badge ${
                  trialBalanceQuery.data.isBalanced ? "clz-badge-settled" : "clz-badge-overdue"
                }`}
              >
                {trialBalanceQuery.data.isBalanced ? "Equilibrado" : "Desequilibrado"}
              </span>
            </div>

            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Conta</th>
                    <th>Saldo Anterior</th>
                    <th>Débito Período</th>
                    <th>Crédito Período</th>
                    <th>Saldo Final</th>
                  </tr>
                </thead>
                <tbody>
                  {trialBalanceQuery.data.rows.map((row) => (
                    <tr key={row.accountId}>
                      <td>
                        <strong>{row.accountCode}</strong> — {row.accountName}
                      </td>
                      <td>
                        {formatMoneyPtBr(row.openingBalance)} ({row.openingSide})
                      </td>
                      <td>{formatMoneyPtBr(row.periodDebit)}</td>
                      <td>{formatMoneyPtBr(row.periodCredit)}</td>
                      <td>
                        <strong>{formatMoneyPtBr(row.closingBalance)}</strong> ({row.closingSide})
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Totais</th>
                    <th>
                      D {formatMoneyPtBr(trialBalanceQuery.data.totalOpeningDebit)} / C{" "}
                      {formatMoneyPtBr(trialBalanceQuery.data.totalOpeningCredit)}
                    </th>
                    <th>{formatMoneyPtBr(trialBalanceQuery.data.totalPeriodDebit)}</th>
                    <th>{formatMoneyPtBr(trialBalanceQuery.data.totalPeriodCredit)}</th>
                    <th>
                      D {formatMoneyPtBr(trialBalanceQuery.data.totalClosingDebit)} / C{" "}
                      {formatMoneyPtBr(trialBalanceQuery.data.totalClosingCredit)}
                    </th>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        ) : null
      ) : null}

      {reportType === "general-ledger" && dateRangeValid ? (
        !ledgerAccountId ? (
          <p className="clz-muted">Selecione uma conta analítica para visualizar o Razão.</p>
        ) : generalLedgerQuery.isLoading ? (
          <p>Carregando Razão Analítico...</p>
        ) : generalLedgerQuery.data ? (
          <div className="clz-workspace">
            <div className="clz-action-bar">
              <span className="clz-badge">
                {DATA_SOURCE_LABELS[generalLedgerQuery.data.dataSource] ??
                  generalLedgerQuery.data.dataSource}
              </span>
            </div>

            <div className="clz-kpi-grid">
              <article className="clz-card clz-kpi-card">
                <span className="clz-kpi-label">Saldo Anterior</span>
                <strong className="clz-kpi-value">
                  {formatMoneyPtBr(generalLedgerQuery.data.openingBalance)} (
                  {generalLedgerQuery.data.openingSide})
                </strong>
              </article>
              <article className="clz-card clz-kpi-card">
                <span className="clz-kpi-label">Total Débito</span>
                <strong className="clz-kpi-value">
                  {formatMoneyPtBr(generalLedgerQuery.data.totalDebit)}
                </strong>
              </article>
              <article className="clz-card clz-kpi-card">
                <span className="clz-kpi-label">Total Crédito</span>
                <strong className="clz-kpi-value">
                  {formatMoneyPtBr(generalLedgerQuery.data.totalCredit)}
                </strong>
              </article>
              <article className="clz-card clz-kpi-card clz-kpi-highlight">
                <span className="clz-kpi-label">Saldo Final</span>
                <strong className="clz-kpi-value">
                  {formatMoneyPtBr(generalLedgerQuery.data.closingBalance)} (
                  {generalLedgerQuery.data.closingSide})
                </strong>
              </article>
            </div>

            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Lançamento</th>
                    <th>Histórico</th>
                    <th>Débito</th>
                    <th>Crédito</th>
                    <th>Saldo Acumulado</th>
                  </tr>
                </thead>
                <tbody>
                  {generalLedgerQuery.data.items.map((mov) => (
                    <tr key={mov.lineId}>
                      <td>{formatLocalDatePtBr(mov.entryDate)}</td>
                      <td>
                        <button
                          type="button"
                          className="clz-btn clz-btn-ghost"
                          onClick={() => onSelectEntry(mov.journalEntryId)}
                        >
                          {mov.entryNumber}
                        </button>
                      </td>
                      <td>{mov.description}</td>
                      <td>{formatMoneyPtBr(mov.debit)}</td>
                      <td>{formatMoneyPtBr(mov.credit)}</td>
                      <td>
                        <strong>{formatMoneyPtBr(mov.runningBalance)}</strong> ({mov.runningSide})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="clz-pagination">
              <button
                type="button"
                className="clz-btn clz-btn-ghost"
                disabled={ledgerHistory.length === 0 || generalLedgerQuery.isFetching}
                onClick={() => {
                  const prev = ledgerHistory[ledgerHistory.length - 1];
                  setLedgerHistory((h) => h.slice(0, -1));
                  setLedgerCursor(prev || null);
                }}
              >
                Página anterior
              </button>
              <button
                type="button"
                className="clz-btn clz-btn-ghost"
                disabled={
                  !generalLedgerQuery.data.pageInfo.hasNextPage || generalLedgerQuery.isFetching
                }
                onClick={() => {
                  const next = generalLedgerQuery.data?.pageInfo.nextCursor;
                  if (!next) return;
                  setLedgerHistory((h) => [...h, ledgerCursor ?? ""]);
                  setLedgerCursor(next);
                }}
              >
                Próxima página
              </button>
            </div>
          </div>
        ) : null
      ) : null}

      {reportType === "dre" && dateRangeValid ? (
        dreQuery.isLoading ? (
          <p>Calculando DRE...</p>
        ) : dreQuery.data ? (
          <div className="clz-workspace">
            <div className="clz-action-bar">
              <span className="clz-badge">
                {DATA_SOURCE_LABELS[dreQuery.data.dataSource] ?? dreQuery.data.dataSource}
              </span>
            </div>

            <div className="clz-kpi-grid">
              <article className="clz-card clz-kpi-card">
                <span className="clz-kpi-label">Receita Líquida</span>
                <strong className="clz-kpi-value">{formatMoneyPtBr(dreQuery.data.netRevenue)}</strong>
              </article>
              <article className="clz-card clz-kpi-card clz-kpi-highlight">
                <span className="clz-kpi-label">Resultado Líquido</span>
                <strong className="clz-kpi-value">{formatMoneyPtBr(dreQuery.data.netIncome)}</strong>
              </article>
              <article className="clz-card clz-kpi-card">
                <span className="clz-kpi-label">Margem Líquida</span>
                <strong className="clz-kpi-value">
                  {dreQuery.data.netMarginPercent !== null
                    ? `${dreQuery.data.netMarginPercent}%`
                    : "—"}
                </strong>
              </article>
            </div>

            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Rubrica</th>
                    <th>Sinal</th>
                    <th>Valor</th>
                    <th>Rastreabilidade (Drill-down)</th>
                  </tr>
                </thead>
                <tbody>
                  {dreQuery.data.sections.map((sec) => (
                    <tr key={sec.code} className={sec.kind !== "GROUP" ? "is-selected" : undefined}>
                      <td>
                        <strong>{sec.label}</strong>
                        {sec.accounts.length > 0 ? (
                          <div className="clz-muted" style={{ fontSize: "0.78rem" }}>
                            {sec.accounts
                              .map((a) => `${a.accountCode} ${a.accountName}: ${formatMoneyPtBr(a.amount)}`)
                              .join(" • ")}
                          </div>
                        ) : null}
                      </td>
                      <td>{sec.sign}</td>
                      <td>
                        <strong>{formatMoneyPtBr(sec.amount)}</strong>
                      </td>
                      <td>
                        {sec.journalEntryIds.length > 0 ? (
                          <div className="clz-action-bar">
                            {sec.journalEntryIds.slice(0, 5).map((entryId, idx) => (
                              <button
                                key={entryId}
                                type="button"
                                className="clz-btn clz-btn-ghost"
                                onClick={() => onSelectEntry(entryId)}
                              >
                                Ver lançamento {idx + 1}
                              </button>
                            ))}
                            {sec.journalEntryIds.length > 5 ? (
                              <span className="clz-muted">
                                +{sec.journalEntryIds.length - 5}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null
      ) : null}
    </section>
  );
}
