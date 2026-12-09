import React, { useEffect, useMemo, useRef, useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { formatInstantManausPtBr } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { upsertPostingSettingsSchema } from "../schemas";
import type { AccountingAccountView, AccountingContextKey, AccountingPostingRegime } from "../types";
import {
  useAccountingPostingSettings,
  useUpsertAccountingPostingSettings,
} from "../use-accounting-queries";

interface PostingSettingsPanelProps {
  context: AccountingContextKey;
  accounts: AccountingAccountView[];
  canRead: boolean;
  canWriteCompany: boolean;
  onSaved: (message: string) => void;
}

export function PostingSettingsPanel({
  context,
  accounts,
  canRead,
  canWriteCompany,
  onSaved,
}: PostingSettingsPanelProps) {
  const settingsQuery = useAccountingPostingSettings(context, canRead);
  const mutation = useUpsertAccountingPostingSettings(context);

  const [autoPostingEnabled, setAutoPostingEnabled] = useState(false);
  const [regime, setRegime] = useState<AccountingPostingRegime>("CASH");
  const [payablesControlAccountId, setPayablesControlAccountId] = useState("");
  const [receivablesControlAccountId, setReceivablesControlAccountId] = useState("");
  const [interestExpenseAccountId, setInterestExpenseAccountId] = useState("");
  const [interestRevenueAccountId, setInterestRevenueAccountId] = useState("");
  const [discountReceivedAccountId, setDiscountReceivedAccountId] = useState("");
  const [discountGrantedAccountId, setDiscountGrantedAccountId] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("acc-pset"));

  const resetMutationRef = useRef(() => {});
  resetMutationRef.current = () => mutation.reset();
  const activeContextRef = useRef(context);
  activeContextRef.current = context;

  const rotateKey = () => setIdempotencyKey(createIdempotencyKey("acc-pset"));

  useEffect(() => {
    resetMutationRef.current();
    setValidationError(null);
    setIdempotencyKey(createIdempotencyKey("acc-pset"));
  }, [context.tenantId, context.companyId, context.branchId]);

  useEffect(() => {
    if (!settingsQuery.data) return;
    const s = settingsQuery.data;
    setAutoPostingEnabled(s.autoPostingEnabled);
    setRegime(s.regime);
    setPayablesControlAccountId(s.payablesControlAccountId ?? "");
    setReceivablesControlAccountId(s.receivablesControlAccountId ?? "");
    setInterestExpenseAccountId(s.interestExpenseAccountId ?? "");
    setInterestRevenueAccountId(s.interestRevenueAccountId ?? "");
    setDiscountReceivedAccountId(s.discountReceivedAccountId ?? "");
    setDiscountGrantedAccountId(s.discountGrantedAccountId ?? "");
  }, [settingsQuery.data]);

  const postingAccounts = useMemo(
    () => accounts.filter((a) => a.isPosting && a.isActive),
    [accounts],
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);

    const parsed = upsertPostingSettingsSchema.safeParse({
      autoPostingEnabled,
      regime,
      payablesControlAccountId,
      receivablesControlAccountId,
      interestExpenseAccountId,
      interestRevenueAccountId,
      discountReceivedAccountId,
      discountGrantedAccountId,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Configuração inválida.");
      return;
    }

    const d = parsed.data;
    const snapshot = { ...context };
    try {
      await mutation.mutateAsync({
        idempotencyKey,
        payload: {
          autoPostingEnabled: d.autoPostingEnabled,
          regime: d.regime,
          payablesControlAccountId: d.payablesControlAccountId || null,
          receivablesControlAccountId: d.receivablesControlAccountId || null,
          interestExpenseAccountId: d.interestExpenseAccountId || null,
          interestRevenueAccountId: d.interestRevenueAccountId || null,
          discountReceivedAccountId: d.discountReceivedAccountId || null,
          discountGrantedAccountId: d.discountGrantedAccountId || null,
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
      rotateKey();
      onSaved("Regras de contabilização automática salvas com sucesso.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  function renderAccountSelect(
    label: string,
    value: string,
    onChange: (next: string) => void,
  ) {
    return (
      <label className="clz-field">
        <span>{label}</span>
        <select
          aria-label={label}
          value={value}
          disabled={!canWriteCompany}
          onChange={(e) => {
            onChange(e.target.value);
            rotateKey();
          }}
        >
          <option value="">Não configurada</option>
          {postingAccounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.code} — {acc.name}
            </option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <section className="clz-card" aria-label="Regras de contabilização automática">
      <div className="clz-workspace-header" style={{ marginBottom: "1rem" }}>
        <div>
          <h2 className="serif-heading" style={{ margin: 0 }}>
            Regras de Contabilização Automática
          </h2>
          <p className="clz-muted" style={{ margin: "0.25rem 0 0" }}>
            {settingsQuery.data?.updatedAt
              ? `Última atualização: ${formatInstantManausPtBr(settingsQuery.data.updatedAt)}`
              : "Usando configuração padrão implícita (Caixa / desabilitada)"}
          </p>
        </div>
      </div>

      {!canWriteCompany ? (
        <div role="status" className="clz-alert clz-alert-info" style={{ marginBottom: "1rem" }}>
          Somente usuários com permissão <code>accounting.write</code> em escopo de empresa/tenant
          podem alterar as regras de contabilização.
        </div>
      ) : null}

      {validationError ? (
        <div role="alert" className="clz-alert clz-alert-error" style={{ marginBottom: "0.75rem" }}>
          {validationError}
        </div>
      ) : null}
      <ProblemAlert error={settingsQuery.error ?? mutation.error} />

      {settingsQuery.isLoading ? (
        <p>Carregando parâmetros de contabilização...</p>
      ) : settingsQuery.data ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="clz-form">
          <div className="clz-form-row">
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.95rem" }}>
              <input
                type="checkbox"
                aria-label="Habilitar contabilização automática"
                checked={autoPostingEnabled}
                disabled={!canWriteCompany}
                onChange={(e) => {
                  setAutoPostingEnabled(e.target.checked);
                  rotateKey();
                }}
              />
              Habilitar contabilização automática (`autoPostingEnabled`)
            </label>

            <label className="clz-field">
              <span>Regime contábil</span>
              <select
                aria-label="Regime contábil"
                value={regime}
                disabled={!canWriteCompany}
                onChange={(e) => {
                  setRegime(e.target.value as AccountingPostingRegime);
                  rotateKey();
                }}
              >
                <option value="CASH">Regime de Caixa (CASH)</option>
                <option value="ACCRUAL">Regime de Competência (ACCRUAL)</option>
              </select>
            </label>
          </div>

          <div className="clz-form-row">
            {renderAccountSelect(
              "Conta de Controle — Contas a Pagar",
              payablesControlAccountId,
              setPayablesControlAccountId,
            )}
            {renderAccountSelect(
              "Conta de Controle — Contas a Receber",
              receivablesControlAccountId,
              setReceivablesControlAccountId,
            )}
          </div>

          <div className="clz-form-row">
            {renderAccountSelect(
              "Despesa com Juros e Multas",
              interestExpenseAccountId,
              setInterestExpenseAccountId,
            )}
            {renderAccountSelect(
              "Receita de Juros e Multas",
              interestRevenueAccountId,
              setInterestRevenueAccountId,
            )}
          </div>

          <div className="clz-form-row">
            {renderAccountSelect(
              "Descontos Obtidos",
              discountReceivedAccountId,
              setDiscountReceivedAccountId,
            )}
            {renderAccountSelect(
              "Descontos Concedidos",
              discountGrantedAccountId,
              setDiscountGrantedAccountId,
            )}
          </div>

          {canWriteCompany ? (
            <div className="clz-modal-actions">
              <button type="submit" className="clz-btn clz-btn-primary" disabled={mutation.isPending}>
                {mutation.isPending ? "Salvando..." : "Salvar regras de contabilização"}
              </button>
            </div>
          ) : null}
        </form>
      ) : null}
    </section>
  );
}
