import React, { useEffect, useMemo, useRef, useState } from "react";
import { hasPermission } from "@/features/auth/permissions";
import { useApplicationContext } from "@/features/context-selector/ApplicationContext";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { formatInstantManausPtBr, formatLocalDatePtBr } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { formatMoneyPtBr } from "@/shared/utils/money";
import { CreateBankAccountModal } from "./components/CreateBankAccountModal";
import { UndoReconciliationModal } from "./components/UndoReconciliationModal";
import { createStatementImportSchema, MAX_STATEMENT_BYTES } from "./schemas";
import type {
  BankTransactionStatus,
  ReconciliationContextKey,
  ReconciliationStatusFilter,
  StatementFormat,
} from "./types";
import {
  useBankAccounts,
  useBankTransactions,
  useImportBankStatement,
  useMatchReconciliation,
  useReconciliations,
  useStatementImports,
} from "./use-reconciliation-queries";

type ReconciliationSubTab = "imports" | "transactions" | "trail";

const TX_STATUS_LABELS: Record<string, string> = {
  UNMATCHED: "Pendente",
  RECONCILED: "Conciliada",
};

const IMPORT_OUTCOME_LABELS: Record<string, string> = {
  NEW_IMPORT: "Nova importação",
  DUPLICATE_FILE: "Arquivo duplicado",
};

const REC_STATUS_LABELS: Record<string, string> = {
  MATCHED: "Conciliada",
  ACTIVE: "Ativa",
  UNDONE: "Desfeita",
  REVERSED: "Estornada",
};

export function ReconciliationWorkspace() {
  const { identity } = useApplicationContext();

  const context: ReconciliationContextKey | null = useMemo(() => {
    if (!identity) return null;
    return {
      tenantId: identity.activeContext.tenantId,
      companyId: identity.activeContext.companyId,
      branchId: identity.activeContext.branchId,
    };
  }, [identity]);

  const permissions = identity?.activeContext.permissions ?? [];
  const requiresBranchSelection = Boolean(
    identity &&
      !identity.activeContext.tenantWideAccess &&
      identity.activeContext.allowedCompanyIds.length === 0 &&
      !identity.activeContext.branchId,
  );

  const canReadBank = hasPermission(permissions, "bank.read");
  const canWriteBank = hasPermission(permissions, "bank.write");
  const canReadReconciliations = hasPermission(permissions, "reconciliation.read");
  const canWriteReconciliations = hasPermission(permissions, "reconciliation.write");
  const canReadAny = canReadBank || canReadReconciliations;
  const isReadOnly = canReadAny && !canWriteBank && !canWriteReconciliations;

  const [subTab, setSubTab] = useState<ReconciliationSubTab>("imports");
  const [selectedBankAccountId, setSelectedBankAccountId] = useState("");
  const [txStatusFilter, setTxStatusFilter] = useState<BankTransactionStatus | "">("");
  const [recStatusFilter, setRecStatusFilter] = useState<ReconciliationStatusFilter | "">("");

  const [importsCursor, setImportsCursor] = useState<string | null>(null);
  const [importsHistory, setImportsHistory] = useState<string[]>([]);
  const [txCursor, setTxCursor] = useState<string | null>(null);
  const [txHistory, setTxHistory] = useState<string[]>([]);
  const [recCursor, setRecCursor] = useState<string | null>(null);
  const [recHistory, setRecHistory] = useState<string[]>([]);

  const [createAccountOpen, setCreateAccountOpen] = useState(false);
  const [undoTargetId, setUndoTargetId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Import form state
  const [importFormat, setImportFormat] = useState<StatementFormat>("OFX");
  const [importFileName, setImportFileName] = useState("");
  const [importContent, setImportContent] = useState("");
  const [importValidationError, setImportValidationError] = useState<string | null>(null);
  const [importIdempotencyKey, setImportIdempotencyKey] = useState(() =>
    createIdempotencyKey("bank-imp"),
  );
  const [matchingKeyMap, setMatchingKeyMap] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedBankAccountId("");
    setImportsCursor(null);
    setImportsHistory([]);
    setTxCursor(null);
    setTxHistory([]);
    setRecCursor(null);
    setRecHistory([]);
    setCreateAccountOpen(false);
    setUndoTargetId(null);
    setNotice(null);
    setImportFileName("");
    setImportContent("");
    setImportValidationError(null);
    setImportIdempotencyKey(createIdempotencyKey("bank-imp"));
    setMatchingKeyMap({});
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [context?.tenantId, context?.companyId, context?.branchId]);

  const bankEnabled = canReadBank && !requiresBranchSelection;
  const recEnabled = canReadReconciliations && !requiresBranchSelection;

  const accountsQuery = useBankAccounts(context, bankEnabled);
  const importsQuery = useStatementImports(
    context,
    { bankAccountId: selectedBankAccountId, cursor: importsCursor },
    bankEnabled,
  );
  const transactionsQuery = useBankTransactions(
    context,
    { bankAccountId: selectedBankAccountId, status: txStatusFilter, cursor: txCursor },
    bankEnabled,
  );
  const reconciliationsQuery = useReconciliations(
    context,
    { bankAccountId: selectedBankAccountId, status: recStatusFilter, cursor: recCursor },
    recEnabled,
  );

  const importMutation = useImportBankStatement(
    context ?? { tenantId: "", companyId: "", branchId: null },
  );
  const matchMutation = useMatchReconciliation(
    context ?? { tenantId: "", companyId: "", branchId: null },
  );

  if (!context) return null;

  if (requiresBranchSelection) {
    return (
      <section role="status" className="clz-card">
        <h2 className="serif-heading">Selecione uma unidade autorizada</h2>
        <p>
          Seu vínculo atual possui acesso restrito por unidade. Escolha uma filial no seletor
          superior para consultar e operar a conciliação bancária.
        </p>
      </section>
    );
  }

  if (!canReadAny) {
    return (
      <section role="alert" className="clz-card">
        <h2 className="serif-heading">Acesso à conciliação bancária restrito</h2>
        <p>
          Seu vínculo atual ({identity?.activeContext.roleCode}) não possui permissões{" "}
          <code>bank.read</code> ou <code>reconciliation.read</code>.
        </p>
      </section>
    );
  }

  const accounts = accountsQuery.data?.items ?? [];
  const imports = importsQuery.data?.items ?? [];
  const transactions = transactionsQuery.data?.items ?? [];
  const reconciliations = reconciliationsQuery.data?.items ?? [];

  function handleBankAccountChange(nextId: string) {
    setSelectedBankAccountId(nextId);
    setImportsCursor(null);
    setImportsHistory([]);
    setTxCursor(null);
    setTxHistory([]);
    setRecCursor(null);
    setRecHistory([]);
    setImportIdempotencyKey(createIdempotencyKey("bank-imp"));
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setImportValidationError(null);
    const file = e.target.files?.[0];
    if (!file) {
      setImportFileName("");
      setImportContent("");
      return;
    }
    if (file.size === 0) {
      setImportFileName("");
      setImportContent("");
      setImportValidationError("O arquivo de extrato está vazio.");
      return;
    }
    if (file.size > MAX_STATEMENT_BYTES) {
      setImportFileName("");
      setImportContent("");
      setImportValidationError("O arquivo excede o limite máximo de 1 MiB.");
      return;
    }

    const lower = file.name.toLowerCase();
    if (lower.endsWith(".csv")) {
      setImportFormat("CSV");
    } else if (lower.endsWith(".ofx")) {
      setImportFormat("OFX");
    }

    const text = await file.text();
    if (!text.trim()) {
      setImportFileName("");
      setImportContent("");
      setImportValidationError("O arquivo de extrato está vazio.");
      return;
    }
    setImportFileName(file.name);
    setImportContent(text);
    setImportIdempotencyKey(createIdempotencyKey("bank-imp"));
  }

  async function handleImportSubmit(e: React.FormEvent) {
    e.preventDefault();
    setImportValidationError(null);
    setNotice(null);

    const parsed = createStatementImportSchema.safeParse({
      bankAccountId: selectedBankAccountId,
      format: importFormat,
      fileName: importFileName,
      content: importContent,
    });
    if (!parsed.success) {
      setImportValidationError(parsed.error.issues[0]?.message ?? "Dados de importação inválidos.");
      return;
    }

    try {
      const result = await importMutation.mutateAsync({
        idempotencyKey: importIdempotencyKey,
        payload: parsed.data,
      });
      setImportFileName("");
      setImportContent("");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setImportIdempotencyKey(createIdempotencyKey("bank-imp"));
      setNotice(
        `Extrato importado (${IMPORT_OUTCOME_LABELS[result.importOutcome] ?? result.importOutcome}): ${result.insertedLines} inserida(s), ${result.duplicateLines} duplicada(s).`,
      );
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleMatch(bankTransactionId: string, financialRecordId: string) {
    setNotice(null);
    const pairKey = `${bankTransactionId}:${financialRecordId}`;
    const key = matchingKeyMap[pairKey] ?? createIdempotencyKey("rec-match");
    setMatchingKeyMap((prev) => ({ ...prev, [pairKey]: key }));

    try {
      await matchMutation.mutateAsync({
        idempotencyKey: key,
        payload: { bankTransactionId, financialRecordId },
      });
      setMatchingKeyMap((prev) => {
        const next = { ...prev };
        delete next[pairKey];
        return next;
      });
      setNotice("Conciliação bancária realizada com sucesso.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-workspace">
      <div className="clz-workspace-header">
        <div>
          <h1 className="serif-heading" style={{ margin: 0 }}>
            Conciliação Bancária
          </h1>
          <p className="clz-muted" style={{ margin: "0.25rem 0 0" }}>
            Importação OFX/CSV e pareamento 1:1 • Contexto: {identity?.activeContext.companyTradeName}
            {identity?.activeContext.branchName ? ` / ${identity.activeContext.branchName}` : ""}
          </p>
        </div>

        <div className="clz-action-bar">
          {canWriteBank ? (
            <button
              type="button"
              className="clz-btn clz-btn-primary"
              onClick={() => {
                setNotice(null);
                setCreateAccountOpen(true);
              }}
            >
              Nova conta bancária
            </button>
          ) : null}
        </div>
      </div>

      {isReadOnly ? (
        <div role="status" className="clz-alert clz-alert-info">
          <strong>Modo somente leitura:</strong> seu papel atual permite consultar extratos e
          conciliações, mas não possui permissões de importação ou pareamento.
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
          importsQuery.error ??
          transactionsQuery.error ??
          reconciliationsQuery.error ??
          importMutation.error ??
          matchMutation.error
        }
      />

      <section className="clz-card">
        <div className="clz-filter-bar" style={{ alignItems: "flex-end" }}>
          <label className="clz-field" style={{ minWidth: "260px" }}>
            <span>Conta bancária</span>
            <select
              aria-label="Conta bancária"
              value={selectedBankAccountId}
              onChange={(e) => handleBankAccountChange(e.target.value)}
            >
              <option value="">Todas as contas</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.bankCode} — {acc.bankName} ({acc.accountNumber})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="clz-tabs" role="tablist" aria-label="Visões da conciliação bancária">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "imports"}
            className={`clz-tab ${subTab === "imports" ? "is-active" : ""}`}
            onClick={() => setSubTab("imports")}
          >
            Contas & Importação OFX/CSV
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "transactions"}
            className={`clz-tab ${subTab === "transactions" ? "is-active" : ""}`}
            onClick={() => setSubTab("transactions")}
          >
            Movimentações & Sugestões
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "trail"}
            className={`clz-tab ${subTab === "trail" ? "is-active" : ""}`}
            onClick={() => setSubTab("trail")}
          >
            Trilha de Conciliações
          </button>
        </div>
      </section>

      {subTab === "imports" ? (
        <section className="clz-card" aria-label="Importação de extratos OFX/CSV">
          <h2 className="serif-heading" style={{ marginTop: 0 }}>
            Importar extrato bancário (OFX / CSV)
          </h2>

          {canWriteBank ? (
            <form onSubmit={(e) => void handleImportSubmit(e)} className="clz-form" style={{ marginBottom: "1.25rem" }}>
              {importValidationError ? (
                <div role="alert" className="clz-alert clz-alert-error">
                  {importValidationError}
                </div>
              ) : null}

              <div className="clz-form-row">
                <label className="clz-field">
                  <span>Formato</span>
                  <select
                    aria-label="Formato do extrato"
                    value={importFormat}
                    onChange={(e) => {
                      setImportFormat(e.target.value as StatementFormat);
                      setImportIdempotencyKey(createIdempotencyKey("bank-imp"));
                    }}
                  >
                    <option value="OFX">OFX</option>
                    <option value="CSV">CSV</option>
                  </select>
                </label>

                <label className="clz-field">
                  <span>Arquivo (.ofx ou .csv, máx. 1 MiB)</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    aria-label="Arquivo de extrato"
                    accept=".ofx,.csv,text/csv,application/x-ofx"
                    onChange={(e) => void handleFileChange(e)}
                  />
                </label>
              </div>

              {importFileName ? (
                <div className="clz-muted">Arquivo selecionado: {importFileName}</div>
              ) : null}

              <div className="clz-modal-actions">
                <button
                  type="submit"
                  className="clz-btn clz-btn-primary"
                  disabled={importMutation.isPending}
                >
                  {importMutation.isPending ? "Importando..." : "Importar extrato"}
                </button>
              </div>
            </form>
          ) : null}

          <h3>Histórico de importações</h3>
          {importsQuery.isLoading ? (
            <p>Carregando lotes importados...</p>
          ) : imports.length === 0 ? (
            <p className="clz-muted">Nenhuma importação registrada para os filtros atuais.</p>
          ) : (
            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Arquivo</th>
                    <th>Formato</th>
                    <th>Resultado</th>
                    <th>Linhas (Inseridas / Duplicadas)</th>
                    <th>Importado em</th>
                  </tr>
                </thead>
                <tbody>
                  {imports.map((imp) => (
                    <tr key={imp.id}>
                      <td>
                        <strong>{imp.fileName}</strong>
                      </td>
                      <td>{imp.format}</td>
                      <td>
                        <span className="clz-badge">
                          {IMPORT_OUTCOME_LABELS[imp.importOutcome] ?? imp.importOutcome}
                        </span>
                      </td>
                      <td>
                        {imp.totalLines} ({imp.insertedLines} / {imp.duplicateLines})
                        {imp.duplicateLines > 0 ? (
                          <span className="clz-badge clz-badge-overdue" style={{ marginLeft: "0.5rem" }}>
                            Duplicidades detectadas
                          </span>
                        ) : null}
                      </td>
                      <td>{formatInstantManausPtBr(imp.importedAt)}</td>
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
              disabled={importsHistory.length === 0 || importsQuery.isFetching}
              onClick={() => {
                const prev = importsHistory[importsHistory.length - 1];
                setImportsHistory((h) => h.slice(0, -1));
                setImportsCursor(prev || null);
              }}
            >
              Página anterior
            </button>
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={!importsQuery.data?.pageInfo.hasNextPage || importsQuery.isFetching}
              onClick={() => {
                const next = importsQuery.data?.pageInfo.nextCursor;
                if (!next) return;
                setImportsHistory((h) => [...h, importsCursor ?? ""]);
                setImportsCursor(next);
              }}
            >
              Próxima página
            </button>
          </div>
        </section>
      ) : null}

      {subTab === "transactions" ? (
        <section className="clz-card" aria-label="Movimentações bancárias e sugestões">
          <div className="clz-filter-bar">
            <label className="clz-field">
              <span>Status da movimentação</span>
              <select
                aria-label="Filtrar status da movimentação"
                value={txStatusFilter}
                onChange={(e) => {
                  setTxStatusFilter(e.target.value as BankTransactionStatus | "");
                  setTxCursor(null);
                  setTxHistory([]);
                }}
              >
                <option value="">Todos</option>
                <option value="UNMATCHED">Pendente (UNMATCHED)</option>
                <option value="RECONCILED">Conciliada (RECONCILED)</option>
              </select>
            </label>
          </div>

          {transactionsQuery.isLoading ? (
            <p>Carregando movimentações bancárias...</p>
          ) : transactions.length === 0 ? (
            <p className="clz-muted">Nenhuma movimentação encontrada.</p>
          ) : (
            <div className="clz-list">
              {transactions.map((tx) => (
                <article key={tx.id} className="clz-inline-panel">
                  <div className="clz-workspace-header">
                    <div>
                      <strong>{tx.description}</strong>
                      <div className="clz-muted">
                        Data: {formatLocalDatePtBr(tx.postedDate)} • Direção:{" "}
                        {tx.direction === "CREDIT" ? "Crédito" : "Débito"} • Valor:{" "}
                        <strong>{formatMoneyPtBr(tx.amount)}</strong>
                      </div>
                    </div>
                    <div className="clz-action-bar">
                      <span className={`clz-badge clz-badge-${tx.reconciliationStatus.toLowerCase()}`}>
                        {TX_STATUS_LABELS[tx.reconciliationStatus] ?? tx.reconciliationStatus}
                      </span>
                      {canWriteReconciliations && tx.activeReconciliationId ? (
                        <button
                          type="button"
                          className="clz-btn clz-btn-danger"
                          onClick={() => setUndoTargetId(tx.activeReconciliationId)}
                        >
                          Desfazer conciliação
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {tx.reconciliationStatus === "UNMATCHED" ? (
                    tx.suggestions.length === 0 ? (
                      <p className="clz-muted" style={{ margin: 0 }}>
                        Nenhuma sugestão automática encontrada para esta movimentação.
                      </p>
                    ) : (
                      <ul className="clz-list" aria-label={`Sugestões para ${tx.description}`}>
                        {tx.suggestions.map((sug) => (
                          <li key={sug.financialRecordId} className="clz-list-item">
                            <div>
                              <strong>{sug.description}</strong>
                              {sug.partyName ? ` (${sug.partyName})` : ""} —{" "}
                              {formatMoneyPtBr(sug.openAmount)} • Venc.{" "}
                              {formatLocalDatePtBr(sug.dueDate)}
                              <div className="clz-muted">
                                Score: <strong>{sug.score}/100</strong>
                                {sug.reasons.length > 0 ? ` • ${sug.reasons.join(", ")}` : ""}
                              </div>
                            </div>
                            {canWriteReconciliations ? (
                              <button
                                type="button"
                                className="clz-btn clz-btn-primary"
                                disabled={matchMutation.isPending}
                                onClick={() => void handleMatch(tx.id, sug.financialRecordId)}
                              >
                                {matchMutation.isPending ? "Conciliando..." : "Conciliar"}
                              </button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )
                  ) : null}
                </article>
              ))}
            </div>
          )}

          <div className="clz-pagination">
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={txHistory.length === 0 || transactionsQuery.isFetching}
              onClick={() => {
                const prev = txHistory[txHistory.length - 1];
                setTxHistory((h) => h.slice(0, -1));
                setTxCursor(prev || null);
              }}
            >
              Página anterior
            </button>
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={!transactionsQuery.data?.pageInfo.hasNextPage || transactionsQuery.isFetching}
              onClick={() => {
                const next = transactionsQuery.data?.pageInfo.nextCursor;
                if (!next) return;
                setTxHistory((h) => [...h, txCursor ?? ""]);
                setTxCursor(next);
              }}
            >
              Próxima página
            </button>
          </div>
        </section>
      ) : null}

      {subTab === "trail" ? (
        <section className="clz-card" aria-label="Trilha de conciliações">
          <div className="clz-filter-bar">
            <label className="clz-field">
              <span>Status da conciliação</span>
              <select
                aria-label="Filtrar status da conciliação"
                value={recStatusFilter}
                onChange={(e) => {
                  setRecStatusFilter(e.target.value as ReconciliationStatusFilter | "");
                  setRecCursor(null);
                  setRecHistory([]);
                }}
              >
                <option value="">Todos</option>
                <option value="MATCHED">Conciliada (MATCHED)</option>
                <option value="ACTIVE">Ativa (ACTIVE)</option>
                <option value="UNDONE">Desfeita (UNDONE)</option>
                <option value="REVERSED">Estornada (REVERSED)</option>
              </select>
            </label>
          </div>

          {!canReadReconciliations ? (
            <p className="clz-muted">Sem permissão <code>reconciliation.read</code> para visualizar a trilha.</p>
          ) : reconciliationsQuery.isLoading ? (
            <p>Carregando trilha de conciliações...</p>
          ) : reconciliations.length === 0 ? (
            <p className="clz-muted">Nenhuma conciliação encontrada.</p>
          ) : (
            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Conciliado em</th>
                    <th>Valor</th>
                    <th>Status</th>
                    <th>Observações / Motivo</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {reconciliations.map((rec) => {
                    const isActive = rec.status === "MATCHED" || rec.status === "ACTIVE";
                    return (
                      <tr key={rec.id}>
                        <td>{formatInstantManausPtBr(rec.matchedAt)}</td>
                        <td>
                          <strong>{formatMoneyPtBr(rec.matchedAmount)}</strong>
                        </td>
                        <td>
                          <span className={`clz-badge clz-badge-${rec.status.toLowerCase()}`}>
                            {REC_STATUS_LABELS[rec.status] ?? rec.status}
                          </span>
                        </td>
                        <td>{rec.undoReason || rec.notes || "—"}</td>
                        <td>
                          {canWriteReconciliations && isActive ? (
                            <button
                              type="button"
                              className="clz-btn clz-btn-danger"
                              onClick={() => setUndoTargetId(rec.id)}
                            >
                              Desfazer
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="clz-pagination">
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={recHistory.length === 0 || reconciliationsQuery.isFetching}
              onClick={() => {
                const prev = recHistory[recHistory.length - 1];
                setRecHistory((h) => h.slice(0, -1));
                setRecCursor(prev || null);
              }}
            >
              Página anterior
            </button>
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              disabled={
                !reconciliationsQuery.data?.pageInfo.hasNextPage ||
                reconciliationsQuery.isFetching
              }
              onClick={() => {
                const next = reconciliationsQuery.data?.pageInfo.nextCursor;
                if (!next) return;
                setRecHistory((h) => [...h, recCursor ?? ""]);
                setRecCursor(next);
              }}
            >
              Próxima página
            </button>
          </div>
        </section>
      ) : null}

      {createAccountOpen ? (
        <CreateBankAccountModal
          context={context}
          onClose={() => setCreateAccountOpen(false)}
          onCreated={(msg) => setNotice(msg)}
        />
      ) : null}

      {undoTargetId ? (
        <UndoReconciliationModal
          context={context}
          reconciliationId={undoTargetId}
          onClose={() => setUndoTargetId(null)}
          onUndone={(msg) => setNotice(msg)}
        />
      ) : null}
    </div>
  );
}
