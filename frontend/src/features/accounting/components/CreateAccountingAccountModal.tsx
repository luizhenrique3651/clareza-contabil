import React, { useMemo, useRef, useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { createAccountingAccountSchema } from "../schemas";
import type {
  AccountingAccountType,
  AccountingAccountView,
  AccountingContextKey,
  AccountNormalSide,
  DreGroup,
} from "../types";
import { useCreateAccountingAccount } from "../use-accounting-queries";

interface CreateAccountingAccountModalProps {
  context: AccountingContextKey;
  existingAccounts: AccountingAccountView[];
  onClose: () => void;
  onCreated: (message: string) => void;
}

export function CreateAccountingAccountModal({
  context,
  existingAccounts,
  onClose,
  onCreated,
}: CreateAccountingAccountModalProps) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [accountType, setAccountType] = useState<AccountingAccountType>("ASSET");
  const [normalSide, setNormalSide] = useState<AccountNormalSide>("DEBIT");
  const [dreGroup, setDreGroup] = useState<DreGroup | "">("");
  const [parentId, setParentId] = useState("");
  const [isPosting, setIsPosting] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("acc-acct"));

  const rotateKey = () => setIdempotencyKey(createIdempotencyKey("acc-acct"));
  const mutation = useCreateAccountingAccount(context);
  const activeContextRef = useRef(context);
  activeContextRef.current = context;

  const supportsDreGroup =
    accountType === "REVENUE" || accountType === "COST" || accountType === "EXPENSE";

  const eligibleParents = useMemo(
    () =>
      existingAccounts.filter(
        (a) => !a.isPosting && a.isActive && a.accountType === accountType,
      ),
    [existingAccounts, accountType],
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);

    const parsed = createAccountingAccountSchema.safeParse({
      parentId,
      code: code.toUpperCase(),
      name,
      accountType,
      normalSide,
      dreGroup: supportsDreGroup ? dreGroup : "",
      isPosting,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Verifique os campos da conta.");
      return;
    }

    const data = parsed.data;
    const snapshot = { ...context };
    try {
      await mutation.mutateAsync({
        idempotencyKey,
        payload: {
          parentId: data.parentId || null,
          code: data.code,
          name: data.name,
          accountType: data.accountType,
          normalSide: data.normalSide,
          dreGroup: data.dreGroup ? (data.dreGroup as DreGroup) : null,
          isPosting: data.isPosting,
        },
      });
      const current = activeContextRef.current;
      if (
        current.tenantId !== snapshot.tenantId ||
        current.companyId !== snapshot.companyId ||
        current.branchId !== snapshot.branchId
      ) {
        return;
      }
      onCreated("Conta contábil cadastrada com sucesso.");
      onClose();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="create-acc-title">
      <div className="clz-modal">
        <div className="clz-modal-header">
          <h2 id="create-acc-title" className="serif-heading" style={{ margin: 0 }}>
            Nova conta contábil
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
              <span>Código contábil</span>
              <input
                type="text"
                aria-label="Código contábil"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  rotateKey();
                }}
                placeholder="Ex.: 1.1.01.001"
                required
              />
            </label>

            <label className="clz-field">
              <span>Nome da conta</span>
              <input
                type="text"
                aria-label="Nome da conta"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  rotateKey();
                }}
                placeholder="Ex.: Caixa Geral"
                required
              />
            </label>
          </div>

          <div className="clz-form-row-3">
            <label className="clz-field">
              <span>Tipo</span>
              <select
                aria-label="Tipo da conta"
                value={accountType}
                onChange={(e) => {
                  const nextType = e.target.value as AccountingAccountType;
                  setAccountType(nextType);
                  setParentId("");
                  if (nextType !== "REVENUE" && nextType !== "COST" && nextType !== "EXPENSE") {
                    setDreGroup("");
                  }
                  setNormalSide(
                    nextType === "ASSET" || nextType === "COST" || nextType === "EXPENSE"
                      ? "DEBIT"
                      : "CREDIT",
                  );
                  rotateKey();
                }}
              >
                <option value="ASSET">Ativo (ASSET)</option>
                <option value="LIABILITY">Passivo (LIABILITY)</option>
                <option value="EQUITY">Patrimônio Líquido (EQUITY)</option>
                <option value="REVENUE">Receita (REVENUE)</option>
                <option value="COST">Custo (COST)</option>
                <option value="EXPENSE">Despesa (EXPENSE)</option>
              </select>
            </label>

            <label className="clz-field">
              <span>Natureza</span>
              <select
                aria-label="Natureza"
                value={normalSide}
                onChange={(e) => {
                  setNormalSide(e.target.value as AccountNormalSide);
                  rotateKey();
                }}
              >
                <option value="DEBIT">Devedora (DEBIT)</option>
                <option value="CREDIT">Credora (CREDIT)</option>
              </select>
            </label>

            <label className="clz-field">
              <span>Classificação</span>
              <select
                aria-label="Classificação"
                value={isPosting ? "POSTING" : "SYNTHETIC"}
                onChange={(e) => {
                  setIsPosting(e.target.value === "POSTING");
                  rotateKey();
                }}
              >
                <option value="POSTING">Analítica (aceita lançamentos)</option>
                <option value="SYNTHETIC">Sintética (agrupadora)</option>
              </select>
            </label>
          </div>

          <div className="clz-form-row">
            <label className="clz-field">
              <span>Conta pai sintética (opcional)</span>
              <select
                aria-label="Conta pai"
                value={parentId}
                onChange={(e) => {
                  setParentId(e.target.value);
                  rotateKey();
                }}
              >
                <option value="">Nenhuma (raiz)</option>
                {eligibleParents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </label>

            {supportsDreGroup ? (
              <label className="clz-field">
                <span>Grupo DRE (opcional)</span>
                <select
                  aria-label="Grupo DRE"
                  value={dreGroup}
                  onChange={(e) => {
                    setDreGroup(e.target.value as DreGroup | "");
                    rotateKey();
                  }}
                >
                  <option value="">Nenhum</option>
                  <option value="GROSS_REVENUE">Receita Bruta</option>
                  <option value="REVENUE_DEDUCTIONS">Deduções de Receita</option>
                  <option value="COGS">CMV / CPV / CSP</option>
                  <option value="OPERATING_EXPENSES">Despesas Operacionais</option>
                  <option value="FINANCIAL_REVENUE">Receitas Financeiras</option>
                  <option value="FINANCIAL_EXPENSE">Despesas Financeiras</option>
                  <option value="INCOME_TAX">IRPJ / CSLL</option>
                </select>
              </label>
            ) : null}
          </div>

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
