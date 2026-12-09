import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatInstantManausPtBr, formatLocalDatePtBr } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { formatMoneyPtBr, isPositiveMoney } from "@/shared/utils/money";
import { fetchFinancialEvents, fetchFinancialRecordById } from "../financial-api";
import { cancelFinancialRecordSchema, reverseSettlementSchema } from "../schemas";
import type {
  FinancialContextKey,
  FinancialEventView,
  FinancialRecordView,
  FinancialSettlementView,
} from "../types";
import { useCancelFinancialRecord, useReverseSettlement } from "../use-financial-queries";
import { ProblemAlert } from "./ProblemAlert";

interface RecordDetailDrawerProps {
  context: FinancialContextKey;
  recordId: string;
  canSettle: boolean;
  canCancel: boolean;
  onClose: () => void;
  onOpenSettle: (record: FinancialRecordView) => void;
  onMutated: (message: string) => void;
  refreshToken: number;
}

const STATUS_LABELS: Record<string, string> = {
  OPEN: "Em aberto",
  PARTIALLY_SETTLED: "Parcial",
  SETTLED: "Liquidado",
  OVERDUE: "Vencido",
  CANCELLED: "Cancelado",
};

const EVENT_LABELS: Record<string, string> = {
  PAYMENT: "Baixa de pagamento registrada",
  PAYMENT_REVERSAL: "Estorno de pagamento registrado",
  RECEIPT: "Baixa de recebimento registrada",
  RECEIPT_REVERSAL: "Estorno de recebimento registrado",
};

export function RecordDetailDrawer({
  context,
  recordId,
  canSettle,
  canCancel,
  onClose,
  onOpenSettle,
  onMutated,
  refreshToken,
}: RecordDetailDrawerProps) {
  const [detail, setDetail] = useState<FinancialRecordView | null>(null);
  const [events, setEvents] = useState<FinancialEventView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [reversingSettlement, setReversingSettlement] =
    useState<FinancialSettlementView | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseValidationError, setReverseValidationError] = useState<string | null>(null);
  const [reverseIdempotencyKey, setReverseIdempotencyKey] = useState(() =>
    createIdempotencyKey("fin-rev"),
  );

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelValidationError, setCancelValidationError] = useState<string | null>(null);
  const [cancelIdempotencyKey, setCancelIdempotencyKey] = useState(() =>
    createIdempotencyKey("fin-cancel"),
  );

  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeTargetRef = useRef({
    recordId,
    tenantId: context.tenantId,
    companyId: context.companyId,
    branchId: context.branchId,
  });
  activeTargetRef.current = {
    recordId,
    tenantId: context.tenantId,
    companyId: context.companyId,
    branchId: context.branchId,
  };

  const reverseMutation = useReverseSettlement(context);
  const cancelMutation = useCancelFinancialRecord(context);

  const loadDetailAndTimeline = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const currentSeq = ++requestSeqRef.current;

    setLoading(true);
    setLoadError(null);
    setDetail(null);
    setEvents([]);
    setReversingSettlement(null);
    setCancelOpen(false);

    try {
      const [recordData, eventsData] = await Promise.all([
        fetchFinancialRecordById(context, recordId, controller.signal),
        fetchFinancialEvents(context, { financialRecordId: recordId, limit: 50 }, controller.signal),
      ]);

      if (controller.signal.aborted || currentSeq !== requestSeqRef.current) {
        return;
      }

      setDetail(recordData);
      setEvents(eventsData.items);
      setLoading(false);
    } catch (err) {
      if (controller.signal.aborted || currentSeq !== requestSeqRef.current) {
        return;
      }
      setLoadError(err);
      setLoading(false);
    }
  }, [context, recordId]);

  useEffect(() => {
    void loadDetailAndTimeline();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadDetailAndTimeline, refreshToken]);

  const reversedSettlementIds = useMemo(() => {
    const ids = new Set<string>();
    for (const ev of events) {
      if (ev.eventType === "PAYMENT_REVERSAL" || ev.eventType === "RECEIPT_REVERSAL") {
        const paymentId = ev.payload?.paymentId;
        const receiptId = ev.payload?.receiptId;
        const settlementId = ev.payload?.settlementId;
        if (typeof paymentId === "string") ids.add(paymentId);
        if (typeof receiptId === "string") ids.add(receiptId);
        if (typeof settlementId === "string") ids.add(settlementId);
      }
    }
    return ids;
  }, [events]);

  const canCancelRecord =
    canCancel &&
    detail !== null &&
    detail.persistedStatus === "OPEN" &&
    !isPositiveMoney(detail.settledAmount);

  const canSettleRecord =
    canSettle &&
    detail !== null &&
    detail.persistedStatus !== "CANCELLED" &&
    detail.persistedStatus !== "SETTLED" &&
    isPositiveMoney(detail.openAmount);

  async function handleReverseSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reversingSettlement || !detail) return;
    setReverseValidationError(null);

    const parsed = reverseSettlementSchema.safeParse({ reason: reverseReason });
    if (!parsed.success) {
      setReverseValidationError(parsed.error.issues[0]?.message ?? "Justificativa inválida.");
      return;
    }

    const targetSnapshot = {
      recordId: detail.id,
      tenantId: context.tenantId,
      companyId: context.companyId,
      branchId: context.branchId,
    };

    try {
      await reverseMutation.mutateAsync({
        recordId: detail.id,
        settlementId: reversingSettlement.id,
        idempotencyKey: reverseIdempotencyKey,
        payload: { reason: parsed.data.reason },
      });
      const current = activeTargetRef.current;
      if (
        current.recordId !== targetSnapshot.recordId ||
        current.tenantId !== targetSnapshot.tenantId ||
        current.companyId !== targetSnapshot.companyId ||
        current.branchId !== targetSnapshot.branchId
      ) {
        return;
      }
      setReversingSettlement(null);
      setReverseReason("");
      setReverseIdempotencyKey(createIdempotencyKey("fin-rev"));
      onMutated("Estorno de baixa registrado com sucesso.");
      await loadDetailAndTimeline();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleCancelSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setCancelValidationError(null);

    const parsed = cancelFinancialRecordSchema.safeParse({ reason: cancelReason });
    if (!parsed.success) {
      setCancelValidationError(parsed.error.issues[0]?.message ?? "Justificativa inválida.");
      return;
    }

    const targetSnapshot = {
      recordId: detail.id,
      tenantId: context.tenantId,
      companyId: context.companyId,
      branchId: context.branchId,
    };

    try {
      await cancelMutation.mutateAsync({
        recordId: detail.id,
        idempotencyKey: cancelIdempotencyKey,
        payload: { reason: parsed.data.reason },
      });
      const current = activeTargetRef.current;
      if (
        current.recordId !== targetSnapshot.recordId ||
        current.tenantId !== targetSnapshot.tenantId ||
        current.companyId !== targetSnapshot.companyId ||
        current.branchId !== targetSnapshot.branchId
      ) {
        return;
      }
      setCancelOpen(false);
      setCancelReason("");
      setCancelIdempotencyKey(createIdempotencyKey("fin-cancel"));
      onMutated("Título financeiro cancelado com sucesso.");
      await loadDetailAndTimeline();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <aside
      className="clz-drawer"
      role="region"
      aria-label="Detalhes do título financeiro"
    >
      <div className="clz-drawer-header">
        <div>
          <span className="clz-kpi-label">Detalhe & Auditoria Append-Only</span>
          <h2 className="serif-heading" style={{ margin: "0.2rem 0 0" }}>
            {detail ? detail.description : `Título ${recordId.slice(0, 8)}`}
          </h2>
        </div>
        <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
          Fechar detalhe
        </button>
      </div>

      {loading ? <p>Carregando detalhes e linha do tempo...</p> : null}
      <ProblemAlert error={loadError} fallbackMessage="Erro ao carregar detalhe do título." />

      {detail ? (
        <div className="clz-drawer-body">
          <div className="clz-detail-summary">
            <div>
              <span className="clz-kpi-label">Tipo</span>
              <strong>{detail.recordType === "PAYABLE" ? "Conta a Pagar" : "Conta a Receber"}</strong>
            </div>
            <div>
              <span className="clz-kpi-label">Status</span>
              <span className={`clz-badge clz-badge-${detail.effectiveStatus.toLowerCase()}`}>
                {STATUS_LABELS[detail.effectiveStatus] ?? detail.effectiveStatus}
              </span>
            </div>
            <div>
              <span className="clz-kpi-label">Participante</span>
              <strong>{detail.partyName}</strong>
            </div>
            <div>
              <span className="clz-kpi-label">Vencimento</span>
              <strong>{formatLocalDatePtBr(detail.dueDate)}</strong>
            </div>
            <div>
              <span className="clz-kpi-label">Valor total</span>
              <strong>{formatMoneyPtBr(detail.totalAmount)}</strong>
            </div>
            <div>
              <span className="clz-kpi-label">Liquidado</span>
              <strong>{formatMoneyPtBr(detail.settledAmount)}</strong>
            </div>
            <div>
              <span className="clz-kpi-label">Saldo em aberto</span>
              <strong>{formatMoneyPtBr(detail.openAmount)}</strong>
            </div>
            <div>
              <span className="clz-kpi-label">Categoria</span>
              <span>{detail.categoryName ?? "—"}</span>
            </div>
          </div>

          <div className="clz-action-bar">
            {canSettleRecord ? (
              <button
                type="button"
                className="clz-btn clz-btn-primary"
                onClick={() => onOpenSettle(detail)}
              >
                Registrar baixa
              </button>
            ) : null}

            {canCancelRecord ? (
              <button
                type="button"
                className="clz-btn clz-btn-danger"
                onClick={() => setCancelOpen((prev) => !prev)}
              >
                Cancelar título
              </button>
            ) : null}
          </div>

          {cancelOpen ? (
            <form onSubmit={(e) => void handleCancelSubmit(e)} className="clz-inline-panel">
              <h3 style={{ marginTop: 0 }}>Confirmar cancelamento do título</h3>
              {cancelValidationError ? (
                <div role="alert" className="clz-alert clz-alert-error">
                  {cancelValidationError}
                </div>
              ) : null}
              <ProblemAlert error={cancelMutation.error} />
              <label className="clz-field">
                <span>Motivo do cancelamento</span>
                <input
                  type="text"
                  aria-label="Motivo do cancelamento"
                  value={cancelReason}
                  onChange={(e) => {
                    setCancelReason(e.target.value);
                    setCancelIdempotencyKey(createIdempotencyKey("fin-cancel"));
                  }}
                  placeholder="Ex.: Lançamento em duplicidade"
                  required
                />
              </label>
              <div className="clz-modal-actions">
                <button
                  type="button"
                  className="clz-btn clz-btn-ghost"
                  onClick={() => setCancelOpen(false)}
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  className="clz-btn clz-btn-danger"
                  disabled={cancelMutation.isPending}
                >
                  {cancelMutation.isPending ? "Cancelando..." : "Confirmar cancelamento"}
                </button>
              </div>
            </form>
          ) : null}

          <section aria-label="Baixas registradas">
            <h3>Baixas registradas ({detail.settlements.length})</h3>
            {detail.settlements.length === 0 ? (
              <p className="clz-muted">Nenhuma baixa registrada para este título.</p>
            ) : (
              <ul className="clz-list">
                {detail.settlements.map((s) => {
                  const isReversed = reversedSettlementIds.has(s.id);
                  return (
                    <li key={s.id} className="clz-list-item">
                      <div>
                        <strong>{formatMoneyPtBr(s.amount)}</strong> via {s.paymentMethod} em{" "}
                        {formatLocalDatePtBr(s.settlementDate)}
                        {s.bankReference ? ` • Ref: ${s.bankReference}` : ""}
                        {isReversed ? (
                          <span className="clz-badge clz-badge-cancelled" style={{ marginLeft: "0.5rem" }}>
                            Estornada
                          </span>
                        ) : null}
                      </div>
                      {canSettle && !isReversed && detail.persistedStatus !== "CANCELLED" ? (
                        <button
                          type="button"
                          className="clz-btn clz-btn-ghost"
                          onClick={() => {
                            setReversingSettlement(s);
                            setReverseReason("");
                            setReverseValidationError(null);
                            setReverseIdempotencyKey(createIdempotencyKey("fin-rev"));
                          }}
                        >
                          Estornar
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}

            {reversingSettlement ? (
              <form onSubmit={(e) => void handleReverseSubmit(e)} className="clz-inline-panel">
                <h4 style={{ marginTop: 0 }}>
                  Estornar baixa de {formatMoneyPtBr(reversingSettlement.amount)}
                </h4>
                {reverseValidationError ? (
                  <div role="alert" className="clz-alert clz-alert-error">
                    {reverseValidationError}
                  </div>
                ) : null}
                <ProblemAlert error={reverseMutation.error} />
                <label className="clz-field">
                  <span>Justificativa do estorno</span>
                  <input
                    type="text"
                    aria-label="Justificativa do estorno"
                    value={reverseReason}
                    onChange={(e) => {
                      setReverseReason(e.target.value);
                      setReverseIdempotencyKey(createIdempotencyKey("fin-rev"));
                    }}
                    placeholder="Ex.: Devolução bancária / TED rejeitada"
                    required
                  />
                </label>
                <div className="clz-modal-actions">
                  <button
                    type="button"
                    className="clz-btn clz-btn-ghost"
                    onClick={() => setReversingSettlement(null)}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="clz-btn clz-btn-danger"
                    disabled={reverseMutation.isPending}
                  >
                    {reverseMutation.isPending ? "Estornando..." : "Confirmar estorno"}
                  </button>
                </div>
              </form>
            ) : null}
          </section>

          <section aria-label="Linha do tempo de eventos">
            <h3>Linha do tempo de eventos ({events.length})</h3>
            {events.length === 0 ? (
              <p className="clz-muted">Nenhum evento registrado.</p>
            ) : (
              <ol className="clz-timeline">
                {events.map((ev) => {
                  const note =
                    typeof ev.payload?.note === "string" && ev.payload.note.trim()
                      ? ev.payload.note.trim()
                      : null;
                  return (
                    <li key={ev.id} className="clz-timeline-item">
                      <div>
                        <strong>{EVENT_LABELS[ev.eventType] ?? ev.eventType}</strong>
                        <span className="clz-muted" style={{ marginLeft: "0.5rem" }}>
                          {formatInstantManausPtBr(ev.occurredAt)}
                        </span>
                        {note ? <div className="clz-muted">{note}</div> : null}
                      </div>
                      <div>Valor: {formatMoneyPtBr(ev.amount)}</div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      ) : null}
    </aside>
  );
}
