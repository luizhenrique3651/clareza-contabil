import React, { useRef, useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { reopenAccountingPeriodSchema } from "../schemas";
import type { AccountingContextKey } from "../types";
import { useReopenAccountingPeriod } from "../use-accounting-queries";

interface ReopenPeriodModalProps {
  context: AccountingContextKey;
  year: number;
  month: number;
  onClose: () => void;
  onReopened: (message: string) => void;
}

export function ReopenPeriodModal({
  context,
  year,
  month,
  onClose,
  onReopened,
}: ReopenPeriodModalProps) {
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("acc-reopen"));

  const mutation = useReopenAccountingPeriod(context);
  const activeContextRef = useRef(context);
  activeContextRef.current = context;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);

    const parsed = reopenAccountingPeriodSchema.safeParse({ reason });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Justificativa inválida.");
      return;
    }

    const snapshot = { ...context };
    try {
      await mutation.mutateAsync({
        year,
        month,
        idempotencyKey,
        payload: { reason: parsed.data.reason },
      });
      const current = activeContextRef.current;
      if (
        current.tenantId !== snapshot.tenantId ||
        current.companyId !== snapshot.companyId ||
        current.branchId !== snapshot.branchId
      ) {
        return;
      }
      onReopened(`Competência ${String(month).padStart(2, "0")}/${year} reaberta com sucesso.`);
      onClose();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="reopen-period-title">
      <div className="clz-modal">
        <div className="clz-modal-header">
          <h2 id="reopen-period-title" className="serif-heading" style={{ margin: 0 }}>
            Reabrir competência {String(month).padStart(2, "0")}/{year}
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
            <span>Justificativa auditada (mín. 10 caracteres)</span>
            <input
              type="text"
              aria-label="Justificativa de reabertura"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setIdempotencyKey(createIdempotencyKey("acc-reopen"));
              }}
              placeholder="Ex.: Ajuste fiscal de notas em atraso"
              required
            />
          </label>

          <div className="clz-modal-actions">
            <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="clz-btn clz-btn-danger" disabled={mutation.isPending}>
              {mutation.isPending ? "Reabrindo..." : "Confirmar reabertura"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
