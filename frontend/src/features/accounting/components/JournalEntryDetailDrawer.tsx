import React, { useCallback, useEffect, useRef, useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { formatInstantManausPtBr, formatLocalDatePtBr } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { formatMoneyPtBr } from "@/shared/utils/money";
import { fetchJournalEntryById } from "../accounting-api";
import { reverseJournalEntrySchema } from "../schemas";
import type { AccountingContextKey, JournalEntryDetailView } from "../types";
import { usePostJournalEntry, useReverseJournalEntry } from "../use-accounting-queries";

interface JournalEntryDetailDrawerProps {
  context: AccountingContextKey;
  entryId: string;
  canWrite: boolean;
  onClose: () => void;
  onMutated: (message: string) => void;
}

const ENTRY_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Rascunho",
  POSTED: "Postado",
  REVERSED: "Estornado",
};

export function JournalEntryDetailDrawer({
  context,
  entryId,
  canWrite,
  onClose,
  onMutated,
}: JournalEntryDetailDrawerProps) {
  const [detail, setDetail] = useState<JournalEntryDetailView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState("");
  const [reversalDate, setReversalDate] = useState("");
  const [reverseValidationError, setReverseValidationError] = useState<string | null>(null);

  const [postKey, setPostKey] = useState(() => createIdempotencyKey("acc-post"));
  const [reverseKey, setReverseKey] = useState(() => createIdempotencyKey("acc-rev"));

  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeTargetRef = useRef({
    entryId,
    tenantId: context.tenantId,
    companyId: context.companyId,
    branchId: context.branchId,
  });
  activeTargetRef.current = {
    entryId,
    tenantId: context.tenantId,
    companyId: context.companyId,
    branchId: context.branchId,
  };

  const postMutation = usePostJournalEntry(context);
  const reverseMutation = useReverseJournalEntry(context);
  const resetMutationsRef = useRef(() => {});
  resetMutationsRef.current = () => {
    postMutation.reset();
    reverseMutation.reset();
  };

  const loadDetail = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const currentSeq = ++requestSeqRef.current;

    resetMutationsRef.current();
    setLoading(true);
    setLoadError(null);
    setDetail(null);
    setReverseOpen(false);
    setReverseReason("");
    setReversalDate("");
    setReverseValidationError(null);
    setPostKey(createIdempotencyKey("acc-post"));
    setReverseKey(createIdempotencyKey("acc-rev"));

    try {
      const data = await fetchJournalEntryById(context, entryId, controller.signal);
      if (controller.signal.aborted || currentSeq !== requestSeqRef.current) {
        return;
      }
      setDetail(data);
      setLoading(false);
    } catch (err) {
      if (controller.signal.aborted || currentSeq !== requestSeqRef.current) {
        return;
      }
      setLoadError(err);
      setLoading(false);
    }
  }, [context, entryId]);

  useEffect(() => {
    void loadDetail();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadDetail]);

  async function handlePost() {
    if (!detail) return;
    const snapshot = { ...activeTargetRef.current };
    try {
      await postMutation.mutateAsync({ entryId: detail.id, idempotencyKey: postKey });
      const current = activeTargetRef.current;
      if (
        current.entryId !== snapshot.entryId ||
        current.tenantId !== snapshot.tenantId ||
        current.companyId !== snapshot.companyId ||
        current.branchId !== snapshot.branchId
      ) {
        return;
      }
      setPostKey(createIdempotencyKey("acc-post"));
      onMutated("Lançamento contábil postado com sucesso.");
      await loadDetail();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleReverseSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setReverseValidationError(null);

    const parsed = reverseJournalEntrySchema.safeParse({
      reason: reverseReason,
      reversalDate,
    });
    if (!parsed.success) {
      setReverseValidationError(parsed.error.issues[0]?.message ?? "Justificativa inválida.");
      return;
    }

    const snapshot = { ...activeTargetRef.current };
    try {
      await reverseMutation.mutateAsync({
        entryId: detail.id,
        idempotencyKey: reverseKey,
        payload: {
          reason: parsed.data.reason,
          reversalDate: parsed.data.reversalDate || null,
        },
      });
      const current = activeTargetRef.current;
      if (
        current.entryId !== snapshot.entryId ||
        current.tenantId !== snapshot.tenantId ||
        current.companyId !== snapshot.companyId ||
        current.branchId !== snapshot.branchId
      ) {
        return;
      }
      setReverseOpen(false);
      setReverseReason("");
      setReversalDate("");
      setReverseKey(createIdempotencyKey("acc-rev"));
      onMutated("Estorno contábil registrado com sucesso.");
      await loadDetail();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <aside className="clz-drawer" role="region" aria-label="Detalhes do lançamento contábil">
      <div className="clz-drawer-header">
        <div>
          <span className="clz-kpi-label">Diário & Partidas Dobradas</span>
          <h2 className="serif-heading" style={{ margin: "0.2rem 0 0" }}>
            {detail ? `${detail.entryNumber} — ${detail.description}` : `Lançamento ${entryId.slice(0, 8)}`}
          </h2>
        </div>
        <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
          Fechar detalhe
        </button>
      </div>

      {loading ? <p>Carregando partidas do lançamento...</p> : null}
      <ProblemAlert error={loadError ?? postMutation.error} fallbackMessage="Erro ao carregar lançamento." />

      {detail ? (
        <div className="clz-drawer-body">
          <div className="clz-detail-summary">
            <div>
              <span className="clz-kpi-label">Data contábil</span>
              <strong>{formatLocalDatePtBr(detail.entryDate)}</strong>
            </div>
            <div>
              <span className="clz-kpi-label">Status</span>
              <span className={`clz-badge clz-badge-${detail.status.toLowerCase()}`}>
                {ENTRY_STATUS_LABELS[detail.status] ?? detail.status}
              </span>
            </div>
            <div>
              <span className="clz-kpi-label">Origem</span>
              <strong>{detail.sourceType ?? "MANUAL"}</strong>
            </div>
            <div>
              <span className="clz-kpi-label">Total Débito / Crédito</span>
              <strong>
                {formatMoneyPtBr(detail.totalDebit)} / {formatMoneyPtBr(detail.totalCredit)}
              </strong>
            </div>
            {detail.postedAt ? (
              <div>
                <span className="clz-kpi-label">Postado em</span>
                <span>{formatInstantManausPtBr(detail.postedAt)}</span>
              </div>
            ) : null}
            {detail.reversesEntryId ? (
              <div>
                <span className="clz-kpi-label">Estorna lançamento</span>
                <span>{detail.reversesEntryId}</span>
              </div>
            ) : null}
          </div>

          <div className="clz-action-bar">
            {canWrite && detail.status === "DRAFT" ? (
              <button
                type="button"
                className="clz-btn clz-btn-primary"
                disabled={postMutation.isPending}
                onClick={() => void handlePost()}
              >
                {postMutation.isPending ? "Postando..." : "Postar lançamento"}
              </button>
            ) : null}

            {canWrite && detail.status === "POSTED" ? (
              <button
                type="button"
                className="clz-btn clz-btn-danger"
                onClick={() => setReverseOpen((prev) => !prev)}
              >
                Estornar lançamento
              </button>
            ) : null}
          </div>

          {reverseOpen ? (
            <form onSubmit={(e) => void handleReverseSubmit(e)} className="clz-inline-panel">
              <h3 style={{ marginTop: 0 }}>Confirmar estorno contábil</h3>
              {reverseValidationError ? (
                <div role="alert" className="clz-alert clz-alert-error">
                  {reverseValidationError}
                </div>
              ) : null}
              <ProblemAlert error={reverseMutation.error} />
              <div className="clz-form-row">
                <label className="clz-field">
                  <span>Motivo do estorno</span>
                  <input
                    type="text"
                    aria-label="Motivo do estorno contábil"
                    value={reverseReason}
                    onChange={(e) => {
                      setReverseReason(e.target.value);
                      setReverseKey(createIdempotencyKey("acc-rev"));
                    }}
                    placeholder="Ex.: Lançamento em conta incorreta"
                    required
                  />
                </label>
                <label className="clz-field">
                  <span>Data do estorno (opcional)</span>
                  <input
                    type="date"
                    aria-label="Data do estorno"
                    value={reversalDate}
                    onChange={(e) => {
                      setReversalDate(e.target.value);
                      setReverseKey(createIdempotencyKey("acc-rev"));
                    }}
                  />
                </label>
              </div>
              <div className="clz-modal-actions">
                <button
                  type="button"
                  className="clz-btn clz-btn-ghost"
                  onClick={() => setReverseOpen(false)}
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

          <section aria-label="Partidas do lançamento">
            <h3>Partidas ({detail.lines.length})</h3>
            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Conta</th>
                    <th>Centro de Custo</th>
                    <th>Histórico</th>
                    <th>Débito</th>
                    <th>Crédito</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.lines.map((line) => (
                    <tr key={line.id}>
                      <td>{line.lineNumber}</td>
                      <td>
                        <strong>{line.accountCode}</strong> — {line.accountName}
                      </td>
                      <td>{line.costCenterCode ?? "—"}</td>
                      <td>{line.description ?? "—"}</td>
                      <td>{formatMoneyPtBr(line.debit)}</td>
                      <td>{formatMoneyPtBr(line.credit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
    </aside>
  );
}
