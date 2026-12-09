import { useEffect, useMemo, useState } from "react";
import {
  canCancelAnyFinancial,
  canCancelRecordType,
  canReadAnyFinancial,
  canReadCatalogs as hasCatalogReadPermission,
  canReadPayables as hasPayablesReadPermission,
  canReadReceivables as hasReceivablesReadPermission,
  canSettleAnyFinancial,
  canSettleRecordType,
  canWriteAnyFinancial,
  canWriteCatalogs as hasCatalogWritePermission,
  canWritePayables as hasPayablesWritePermission,
  canWriteReceivables as hasReceivablesWritePermission,
} from "@/features/auth/permissions";
import { useApplicationContext } from "@/features/context-selector/ApplicationContext";
import { formatLocalDatePtBr } from "@/shared/utils/date";
import { formatMoneyPtBr, isPositiveMoney } from "@/shared/utils/money";
import { CreateFinancialRecordModal } from "./components/CreateFinancialRecordModal";
import { FinancialCatalogsModal } from "./components/FinancialCatalogsModal";
import { FinancialSummaryCards } from "./components/FinancialSummaryCards";
import { ProblemAlert } from "./components/ProblemAlert";
import { RecordDetailDrawer } from "./components/RecordDetailDrawer";
import { SettleRecordModal } from "./components/SettleRecordModal";
import type {
  FinancialContextKey,
  FinancialEffectiveStatus,
  FinancialRecordType,
  FinancialRecordView,
} from "./types";
import {
  useCostCenters,
  useFinancialAccounts,
  useFinancialCategories,
  useFinancialParties,
  useFinancialRecords,
  useFinancialSummary,
} from "./use-financial-queries";

const STATUS_LABELS: Record<FinancialEffectiveStatus, string> = {
  OPEN: "Em aberto",
  PARTIALLY_SETTLED: "Parcial",
  SETTLED: "Liquidado",
  OVERDUE: "Vencido",
  CANCELLED: "Cancelado",
};

export function FinancialWorkspace() {
  const { identity } = useApplicationContext();

  const context: FinancialContextKey | null = useMemo(() => {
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
  const canReadPayables = hasPayablesReadPermission(permissions);
  const canReadReceivables = hasReceivablesReadPermission(permissions);
  const canReadFinancial = canReadAnyFinancial(permissions);
  const canWritePayables = hasPayablesWritePermission(permissions);
  const canWriteReceivables = hasReceivablesWritePermission(permissions);
  const canWriteFinancial = canWriteAnyFinancial(permissions);
  const canSettleFinancial = canSettleAnyFinancial(permissions);
  const canCancelFinancial = canCancelAnyFinancial(permissions);
  const canReadCatalogs = hasCatalogReadPermission(permissions);
  const canWriteCatalogs = hasCatalogWritePermission(permissions);

  const isReadOnly =
    canReadFinancial && !canWriteFinancial && !canSettleFinancial && !canCancelFinancial;

  const [typeFilter, setTypeFilter] = useState<FinancialRecordType | "">("");
  const [statusFilter, setStatusFilter] = useState<FinancialEffectiveStatus | "">("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [detailRefreshToken, setDetailRefreshToken] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [catalogsOpen, setCatalogsOpen] = useState(false);
  const [settleTarget, setSettleTarget] = useState<FinancialRecordView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Reseta cursor, seleção e modais quando o contexto operacional muda
  useEffect(() => {
    setCursor(null);
    setCursorHistory([]);
    setSelectedRecordId(null);
    setSettleTarget(null);
    setCreateOpen(false);
    setCatalogsOpen(false);
  }, [context?.tenantId, context?.companyId, context?.branchId]);

  const queriesEnabled = canReadFinancial && !requiresBranchSelection;

  const summaryQuery = useFinancialSummary(context, queriesEnabled);
  const recordsQuery = useFinancialRecords(
    context,
    { type: typeFilter, status: statusFilter, cursor, limit: 25 },
    queriesEnabled,
  );
  const partiesQuery = useFinancialParties(context, canReadCatalogs && !requiresBranchSelection);
  const categoriesQuery = useFinancialCategories(context, canReadCatalogs && !requiresBranchSelection);
  const costCentersQuery = useCostCenters(context, canReadCatalogs && !requiresBranchSelection);
  const accountsQuery = useFinancialAccounts(context, canReadCatalogs && !requiresBranchSelection);

  if (!context) return null;

  if (requiresBranchSelection) {
    return (
      <section role="status" className="clz-card">
        <h2 className="serif-heading">Selecione uma unidade autorizada</h2>
        <p>
          Seu vínculo atual possui acesso restrito por unidade. Escolha uma filial no seletor
          superior para consultar e operar títulos financeiros.
        </p>
      </section>
    );
  }

  if (!canReadFinancial) {
    return (
      <section role="alert" className="clz-card">
        <h2 className="serif-heading">Acesso financeiro restrito</h2>
        <p>
          Seu vínculo atual ({identity?.activeContext.roleCode}) não possui a permissão{" "}
          <code>financial.read</code> para visualizar títulos financeiros.
        </p>
      </section>
    );
  }

  const records = recordsQuery.data?.items ?? [];
  const pageInfo = recordsQuery.data?.pageInfo;
  const selectedRecord = selectedRecordId
    ? records.find((item) => item.id === selectedRecordId) ?? null
    : null;
  const canSettleSelected = selectedRecord
    ? canSettleRecordType(permissions, selectedRecord.recordType)
    : canSettleFinancial;
  const canCancelSelected = selectedRecord
    ? canCancelRecordType(permissions, selectedRecord.recordType)
    : canCancelFinancial;

  function handleTypeChange(next: FinancialRecordType | "") {
    setTypeFilter(next);
    setCursor(null);
    setCursorHistory([]);
  }

  function handleStatusChange(next: FinancialEffectiveStatus | "") {
    setStatusFilter(next);
    setCursor(null);
    setCursorHistory([]);
  }

  function handleNextPage() {
    if (!pageInfo?.hasNextPage || !pageInfo.nextCursor) return;
    setCursorHistory((prev) => [...prev, cursor ?? ""]);
    setCursor(pageInfo.nextCursor);
  }

  function handlePrevPage() {
    if (cursorHistory.length === 0) return;
    const prev = cursorHistory[cursorHistory.length - 1];
    setCursorHistory((h) => h.slice(0, -1));
    setCursor(prev || null);
  }

  return (
    <div className="clz-workspace">
      <div className="clz-workspace-header">
        <div>
          <h1 className="serif-heading" style={{ margin: 0 }}>
            Workspace Financeiro
          </h1>
          <p className="clz-muted" style={{ margin: "0.25rem 0 0" }}>
            Contas a Pagar e a Receber • Contexto: {identity?.activeContext.companyTradeName}
            {identity?.activeContext.branchName ? ` / ${identity.activeContext.branchName}` : ""}
          </p>
        </div>

        <div className="clz-action-bar">
          {canReadCatalogs ? (
            <button
              type="button"
              className="clz-btn clz-btn-ghost"
              onClick={() => setCatalogsOpen(true)}
            >
              Catálogos
            </button>
          ) : null}

          {canWriteFinancial ? (
            <button
              type="button"
              className="clz-btn clz-btn-primary"
              onClick={() => {
                setNotice(null);
                setCreateOpen(true);
              }}
            >
              Novo título
            </button>
          ) : null}
        </div>
      </div>

      {isReadOnly ? (
        <div role="status" className="clz-alert clz-alert-info">
          <strong>Modo somente leitura:</strong> seu papel atual permite consultar títulos e
          indicadores, mas não possui permissões de criação, baixa ou cancelamento.
        </div>
      ) : null}

      {notice ? (
        <div role="status" className="clz-alert clz-alert-success">
          {notice}
        </div>
      ) : null}

      <ProblemAlert error={summaryQuery.error ?? recordsQuery.error} />

      <FinancialSummaryCards summary={summaryQuery.data} isLoading={summaryQuery.isLoading} />

      <section className="clz-card" aria-label="Listagem de títulos financeiros">
        <div className="clz-filter-bar">
          <label className="clz-field">
            <span>Tipo</span>
            <select
              aria-label="Filtrar por tipo"
              value={typeFilter}
              onChange={(e) => handleTypeChange(e.target.value as FinancialRecordType | "")}
            >
              {canReadPayables && canReadReceivables ? <option value="">Todos</option> : null}
              {canReadPayables ? <option value="PAYABLE">Contas a Pagar</option> : null}
              {canReadReceivables ? <option value="RECEIVABLE">Contas a Receber</option> : null}
            </select>
          </label>

          <label className="clz-field">
            <span>Status</span>
            <select
              aria-label="Filtrar por status"
              value={statusFilter}
              onChange={(e) => handleStatusChange(e.target.value as FinancialEffectiveStatus | "")}
            >
              <option value="">Todos</option>
              <option value="OPEN">Em aberto</option>
              <option value="PARTIALLY_SETTLED">Parcial</option>
              <option value="OVERDUE">Vencido</option>
              <option value="SETTLED">Liquidado</option>
              <option value="CANCELLED">Cancelado</option>
            </select>
          </label>
        </div>

        {recordsQuery.isLoading ? (
          <p>Carregando títulos financeiros...</p>
        ) : records.length === 0 ? (
          <p className="clz-muted">Nenhum título encontrado para os filtros selecionados.</p>
        ) : (
          <div className="clz-table-wrap">
            <table className="clz-table">
              <thead>
                <tr>
                  <th>Tipo</th>
                  <th>Descrição</th>
                  <th>Participante</th>
                  <th>Vencimento</th>
                  <th>Total</th>
                  <th>Em aberto</th>
                  <th>Status</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec) => {
                  const canSettleRow =
                    canSettleRecordType(permissions, rec.recordType) &&
                    rec.persistedStatus !== "CANCELLED" &&
                    rec.persistedStatus !== "SETTLED" &&
                    isPositiveMoney(rec.openAmount);

                  return (
                    <tr
                      key={rec.id}
                      className={selectedRecordId === rec.id ? "is-selected" : undefined}
                    >
                      <td>{rec.recordType === "PAYABLE" ? "A Pagar" : "A Receber"}</td>
                      <td>
                        <strong>{rec.description}</strong>
                        {rec.documentNumber ? (
                          <div className="clz-muted" style={{ fontSize: "0.78rem" }}>
                            Doc: {rec.documentNumber}
                          </div>
                        ) : null}
                      </td>
                      <td>{rec.partyName}</td>
                      <td>{formatLocalDatePtBr(rec.dueDate)}</td>
                      <td>{formatMoneyPtBr(rec.totalAmount)}</td>
                      <td>{formatMoneyPtBr(rec.openAmount)}</td>
                      <td>
                        <span className={`clz-badge clz-badge-${rec.effectiveStatus.toLowerCase()}`}>
                          {STATUS_LABELS[rec.effectiveStatus] ?? rec.effectiveStatus}
                        </span>
                      </td>
                      <td>
                        <div className="clz-action-bar">
                          <button
                            type="button"
                            className="clz-btn clz-btn-ghost"
                            onClick={() => setSelectedRecordId(rec.id)}
                          >
                            Detalhes
                          </button>
                          {canSettleRow ? (
                            <button
                              type="button"
                              className="clz-btn clz-btn-primary"
                              onClick={() => {
                                setNotice(null);
                                setSettleTarget(rec);
                              }}
                            >
                              Baixar
                            </button>
                          ) : null}
                        </div>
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
            disabled={cursorHistory.length === 0 || recordsQuery.isFetching}
            onClick={handlePrevPage}
          >
            Página anterior
          </button>
          <button
            type="button"
            className="clz-btn clz-btn-ghost"
            disabled={!pageInfo?.hasNextPage || recordsQuery.isFetching}
            onClick={handleNextPage}
          >
            Próxima página
          </button>
        </div>
      </section>

      {selectedRecordId ? (
        <RecordDetailDrawer
          context={context}
          recordId={selectedRecordId}
          canSettle={canSettleSelected}
          canCancel={canCancelSelected}
          refreshToken={detailRefreshToken}
          onClose={() => setSelectedRecordId(null)}
          onOpenSettle={(rec) => setSettleTarget(rec)}
          onMutated={(msg) => setNotice(msg)}
        />
      ) : null}

      {createOpen ? (
        <CreateFinancialRecordModal
          context={context}
          canWritePayables={canWritePayables}
          canWriteReceivables={canWriteReceivables}
          parties={partiesQuery.data?.items ?? []}
          categories={categoriesQuery.data?.items ?? []}
          costCenters={costCentersQuery.data?.items ?? []}
          onClose={() => setCreateOpen(false)}
          onCreated={(msg) => setNotice(msg)}
        />
      ) : null}

      {settleTarget ? (
        <SettleRecordModal
          context={context}
          record={settleTarget}
          accounts={accountsQuery.data?.items ?? []}
          onClose={() => setSettleTarget(null)}
          onSettled={() => {
            setNotice("Baixa financeira registrada com sucesso.");
            setDetailRefreshToken((t) => t + 1);
          }}
        />
      ) : null}

      {catalogsOpen ? (
        <FinancialCatalogsModal
          context={context}
          canWrite={canWriteCatalogs}
          parties={partiesQuery.data?.items ?? []}
          categories={categoriesQuery.data?.items ?? []}
          costCenters={costCentersQuery.data?.items ?? []}
          accounts={accountsQuery.data?.items ?? []}
          onClose={() => setCatalogsOpen(false)}
        />
      ) : null}
    </div>
  );
}
