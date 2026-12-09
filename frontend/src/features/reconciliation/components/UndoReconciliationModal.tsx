import React, { useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { undoReconciliationSchema } from "../schemas";
import type { ReconciliationContextKey } from "../types";
import { useUndoReconciliation } from "../use-reconciliation-queries";

interface UndoReconciliationModalProps {
  context: ReconciliationContextKey;
  reconciliationId: string;
  onClose: () => void;
  onUndone: (message: string) => void;
}

export function UndoReconciliationModal({
  context,
  reconciliationId,
  onClose,
  onUndone,
}: UndoReconciliationModalProps) {
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("rec-undo"));

  const mutation = useUndoReconciliation(context);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);

    const parsed = undoReconciliationSchema.safeParse({ reason });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Justificativa inválida.");
      return;
    }

    try {
      await mutation.mutateAsync({
        reconciliationId,
        idempotencyKey,
        payload: { reason: parsed.data.reason },
      });
      onUndone("Conciliação desfeita com sucesso.");
      onClose();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="undo-rec-title">
      <div className="clz-modal">
        <div className="clz-modal-header">
          <h2 id="undo-rec-title" className="serif-heading" style={{ margin: 0 }}>
            Desfazer conciliação
          </h2>
          <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
            Fechar
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="clz-form">
          {validationError ? (
            <div role="alert" className="clz-alert clz-alert-error">
              {validationError}
            </div>
          ) : null}
          <ProblemAlert error={mutation.error} />

          <label className="clz-field">
            <span>Motivo do desfazimento</span>
            <input
              type="text"
              aria-label="Motivo do desfazimento"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setIdempotencyKey(createIdempotencyKey("rec-undo"));
              }}
              placeholder="Ex.: Pareamento com título incorreto"
              required
            />
          </label>

          <div className="clz-modal-actions">
            <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="clz-btn clz-btn-danger" disabled={mutation.isPending}>
              {mutation.isPending ? "Desfazendo..." : "Confirmar desfazimento"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
