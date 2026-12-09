import React, { useMemo, useState } from "react";
import { todayManausIsoDate } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { compareMoney, formatMoneyPtBr, toCanonicalMoneyString } from "@/shared/utils/money";
import { createSettlementSchema } from "../schemas";
import { useSettleFinancialRecord } from "../use-financial-queries";
import type {
  FinancialAccountView,
  FinancialContextKey,
  FinancialRecordView,
  PaymentMethod,
} from "../types";
import { ProblemAlert } from "./ProblemAlert";

interface SettleRecordModalProps {
  context: FinancialContextKey;
  record: FinancialRecordView;
  accounts: FinancialAccountView[];
  onClose: () => void;
  onSettled: (updated: FinancialRecordView) => void;
}

export function SettleRecordModal({
  context,
  record,
  accounts,
  onClose,
  onSettled,
}: SettleRecordModalProps) {
  const [settlementDate, setSettlementDate] = useState(todayManausIsoDate());
  const [amount, setAmount] = useState(record.openAmount);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("PIX");
  const [financialAccountId, setFinancialAccountId] = useState("");
  const [bankReference, setBankReference] = useState("");
  const [notes, setNotes] = useState("");
  const [interestAmount, setInterestAmount] = useState("");
  const [fineAmount, setFineAmount] = useState("");
  const [discountAmount, setDiscountAmount] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("fin-settle"));

  const rotateIdempotencyKey = () => setIdempotencyKey(createIdempotencyKey("fin-settle"));

  const mutation = useSettleFinancialRecord(context);

  const scopedAccounts = useMemo(
    () => accounts.filter((a) => a.branchId === null || a.branchId === record.branchId),
    [accounts, record.branchId],
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);

    const parsed = createSettlementSchema.safeParse({
      settlementDate,
      amount,
      paymentMethod,
      financialAccountId,
      bankReference,
      notes,
      interestAmount,
      fineAmount,
      discountAmount,
    });

    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Verifique os campos da baixa.");
      return;
    }

    const data = parsed.data;
    const canonicalAmount = toCanonicalMoneyString(data.amount);
    if (!canonicalAmount) {
      setValidationError("Valor da baixa inválido.");
      return;
    }
    if (compareMoney(canonicalAmount, record.openAmount) > 0) {
      setValidationError("O valor da baixa excede o saldo em aberto do título.");
      return;
    }

    try {
      const updated = await mutation.mutateAsync({
        recordId: record.id,
        idempotencyKey,
        payload: {
          settlementDate: data.settlementDate,
          amount: canonicalAmount,
          paymentMethod: data.paymentMethod,
          financialAccountId: data.financialAccountId || null,
          bankReference: data.bankReference || null,
          notes: data.notes || null,
          interestAmount: data.interestAmount ? toCanonicalMoneyString(data.interestAmount) : null,
          fineAmount: data.fineAmount ? toCanonicalMoneyString(data.fineAmount) : null,
          discountAmount: data.discountAmount ? toCanonicalMoneyString(data.discountAmount) : null,
        },
      });
      onSettled(updated);
      onClose();
    } catch {
      // Erro exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settle-record-title">
      <div className="clz-modal">
        <div className="clz-modal-header">
          <div>
            <h2 id="settle-record-title" className="serif-heading" style={{ margin: 0 }}>
              Registrar baixa financeira
            </h2>
            <p className="clz-muted" style={{ margin: "0.25rem 0 0" }}>
              {record.description} — Saldo em aberto:{" "}
              <strong>{formatMoneyPtBr(record.openAmount)}</strong>
            </p>
          </div>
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

          <div className="clz-form-row">
            <label className="clz-field">
              <span>Valor da baixa (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Valor da baixa"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  rotateIdempotencyKey();
                }}
                required
              />
            </label>

            <label className="clz-field">
              <span>Data da baixa</span>
              <input
                type="date"
                aria-label="Data da baixa"
                value={settlementDate}
                onChange={(e) => {
                  setSettlementDate(e.target.value);
                  rotateIdempotencyKey();
                }}
                required
              />
            </label>
          </div>

          <div className="clz-form-row">
            <label className="clz-field">
              <span>Meio de pagamento</span>
              <select
                aria-label="Meio de pagamento"
                value={paymentMethod}
                onChange={(e) => {
                  setPaymentMethod(e.target.value as PaymentMethod);
                  rotateIdempotencyKey();
                }}
              >
                <option value="PIX">PIX</option>
                <option value="BOLETO">Boleto</option>
                <option value="TED">TED / Transferência</option>
                <option value="BANK_DEBIT">Débito Bancário</option>
                <option value="CASH">Dinheiro</option>
                <option value="CARD">Cartão</option>
                <option value="OTHER">Outro</option>
              </select>
            </label>

            <label className="clz-field">
              <span>Conta financeira (opcional)</span>
              <select
                aria-label="Conta financeira"
                value={financialAccountId}
                onChange={(e) => setFinancialAccountId(e.target.value)}
              >
                <option value="">Padrão da empresa</option>
                {scopedAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.code} — {acc.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="clz-form-row-3">
            <label className="clz-field">
              <span>Juros (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Juros da baixa"
                value={interestAmount}
                onChange={(e) => setInterestAmount(e.target.value)}
                placeholder="0.00"
              />
            </label>
            <label className="clz-field">
              <span>Multa (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Multa da baixa"
                value={fineAmount}
                onChange={(e) => setFineAmount(e.target.value)}
                placeholder="0.00"
              />
            </label>
            <label className="clz-field">
              <span>Desconto (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Desconto da baixa"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                placeholder="0.00"
              />
            </label>
          </div>

          <label className="clz-field">
            <span>Referência bancária (opcional)</span>
            <input
              type="text"
              aria-label="Referência bancária"
              value={bankReference}
              onChange={(e) => setBankReference(e.target.value)}
              placeholder="NSU / ID transação"
            />
          </label>

          <label className="clz-field">
            <span>Observações (opcional)</span>
            <input
              type="text"
              aria-label="Observações"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <div className="clz-modal-actions">
            <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="clz-btn clz-btn-primary" disabled={mutation.isPending}>
              {mutation.isPending ? "Registrando..." : "Confirmar baixa"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
