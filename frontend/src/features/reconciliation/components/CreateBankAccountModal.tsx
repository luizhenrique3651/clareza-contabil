import React, { useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { toCanonicalMoneyString } from "@/shared/utils/money";
import { createBankAccountSchema } from "../schemas";
import type { BankAccountType, ReconciliationContextKey } from "../types";
import { useCreateBankAccount } from "../use-reconciliation-queries";

interface CreateBankAccountModalProps {
  context: ReconciliationContextKey;
  onClose: () => void;
  onCreated: (message: string) => void;
}

export function CreateBankAccountModal({
  context,
  onClose,
  onCreated,
}: CreateBankAccountModalProps) {
  const [bankCode, setBankCode] = useState("");
  const [bankName, setBankName] = useState("");
  const [agencyNumber, setAgencyNumber] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountType, setAccountType] = useState<BankAccountType>("CHECKING");
  const [initialBalance, setInitialBalance] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("bank-acc"));

  const rotateKey = () => setIdempotencyKey(createIdempotencyKey("bank-acc"));
  const mutation = useCreateBankAccount(context);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);

    const parsed = createBankAccountSchema.safeParse({
      bankCode,
      bankName,
      agencyNumber,
      accountNumber,
      accountType,
      initialBalance,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Verifique os dados da conta.");
      return;
    }

    const data = parsed.data;
    try {
      await mutation.mutateAsync({
        idempotencyKey,
        payload: {
          branchId: context.branchId,
          bankCode: data.bankCode,
          bankName: data.bankName,
          agencyNumber: data.agencyNumber || null,
          accountNumber: data.accountNumber,
          accountType: data.accountType,
          initialBalance: data.initialBalance ? toCanonicalMoneyString(data.initialBalance) : null,
        },
      });
      onCreated("Conta bancária cadastrada com sucesso.");
      onClose();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="create-bank-acc-title">
      <div className="clz-modal">
        <div className="clz-modal-header">
          <h2 id="create-bank-acc-title" className="serif-heading" style={{ margin: 0 }}>
            Nova conta bancária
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

          <div className="clz-form-row">
            <label className="clz-field">
              <span>Código do banco</span>
              <input
                type="text"
                aria-label="Código do banco"
                value={bankCode}
                onChange={(e) => {
                  setBankCode(e.target.value);
                  rotateKey();
                }}
                placeholder="Ex.: 001"
                required
              />
            </label>

            <label className="clz-field">
              <span>Nome do banco</span>
              <input
                type="text"
                aria-label="Nome do banco"
                value={bankName}
                onChange={(e) => {
                  setBankName(e.target.value);
                  rotateKey();
                }}
                placeholder="Ex.: Banco do Brasil"
                required
              />
            </label>
          </div>

          <div className="clz-form-row-3">
            <label className="clz-field">
              <span>Agência</span>
              <input
                type="text"
                aria-label="Agência"
                value={agencyNumber}
                onChange={(e) => {
                  setAgencyNumber(e.target.value);
                  rotateKey();
                }}
                placeholder="0001"
              />
            </label>

            <label className="clz-field">
              <span>Número da conta</span>
              <input
                type="text"
                aria-label="Número da conta"
                value={accountNumber}
                onChange={(e) => {
                  setAccountNumber(e.target.value);
                  rotateKey();
                }}
                placeholder="12345-6"
                required
              />
            </label>

            <label className="clz-field">
              <span>Tipo de conta</span>
              <select
                aria-label="Tipo de conta"
                value={accountType}
                onChange={(e) => {
                  setAccountType(e.target.value as BankAccountType);
                  rotateKey();
                }}
              >
                <option value="CHECKING">Conta Corrente</option>
                <option value="SAVINGS">Poupança</option>
                <option value="PAYMENT">Conta Pagamento</option>
              </select>
            </label>
          </div>

          <label className="clz-field">
            <span>Saldo inicial (R$, opcional)</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Saldo inicial"
              value={initialBalance}
              onChange={(e) => {
                setInitialBalance(e.target.value);
                rotateKey();
              }}
              placeholder="0.00"
            />
          </label>

          <div className="clz-modal-actions">
            <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="clz-btn clz-btn-primary" disabled={mutation.isPending}>
              {mutation.isPending ? "Cadastrando..." : "Cadastrar conta"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
