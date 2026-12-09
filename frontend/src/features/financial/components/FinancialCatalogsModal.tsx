import React, { useMemo, useState } from "react";
import { useAccountingAccounts } from "@/features/accounting/use-accounting-queries";
import { canReadAccounting } from "@/features/auth/permissions";
import { useApplicationContext } from "@/features/context-selector/ApplicationContext";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import {
  createCategorySchema,
  createCostCenterSchema,
  createFinancialAccountSchema,
  createPartySchema,
} from "../schemas";
import type {
  CategoryKind,
  CostCenterView,
  FinancialAccountType,
  FinancialAccountView,
  FinancialCategoryView,
  FinancialContextKey,
  PartyRole,
  PartyView,
} from "../types";
import {
  useCreateCategory,
  useCreateCostCenter,
  useCreateFinancialAccount,
  useCreateParty,
} from "../use-financial-queries";
import { ProblemAlert } from "./ProblemAlert";

type CatalogTab = "parties" | "categories" | "costCenters" | "accounts";

interface FinancialCatalogsModalProps {
  context: FinancialContextKey;
  canWrite: boolean;
  parties: PartyView[];
  categories: FinancialCategoryView[];
  costCenters: CostCenterView[];
  accounts: FinancialAccountView[];
  onClose: () => void;
}

export function FinancialCatalogsModal({
  context,
  canWrite,
  parties,
  categories,
  costCenters,
  accounts,
  onClose,
}: FinancialCatalogsModalProps) {
  const { identity } = useApplicationContext();
  const permissions = identity?.activeContext.permissions ?? [];
  const canViewAccountingAccounts = canReadAccounting(permissions);

  const [tab, setTab] = useState<CatalogTab>("parties");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [legalName, setLegalName] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [partyRole, setPartyRole] = useState<PartyRole>("SUPPLIER");
  const [email, setEmail] = useState("");

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [categoryKind, setCategoryKind] = useState<CategoryKind>("EXPENSE");
  const [accountType, setAccountType] = useState<FinancialAccountType>("CHECKING");
  const [accountingAccountId, setAccountingAccountId] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("cat"));

  const accountingAccountsQuery = useAccountingAccounts(
    context,
    { isPosting: true, limit: 100 },
    canViewAccountingAccounts && (tab === "categories" || tab === "accounts"),
  );
  const postingAccountingAccounts = useMemo(
    () => (accountingAccountsQuery.data?.items ?? []).filter((a) => a.isPosting && a.isActive),
    [accountingAccountsQuery.data?.items],
  );

  const rotateIdempotencyKey = () => setIdempotencyKey(createIdempotencyKey("cat"));

  const partyMutation = useCreateParty(context);
  const categoryMutation = useCreateCategory(context);
  const costCenterMutation = useCreateCostCenter(context);
  const accountMutation = useCreateFinancialAccount(context);

  const isSubmitting =
    partyMutation.isPending ||
    categoryMutation.isPending ||
    costCenterMutation.isPending ||
    accountMutation.isPending;

  const activeError =
    partyMutation.error ?? categoryMutation.error ?? costCenterMutation.error ?? accountMutation.error;

  function switchTab(next: CatalogTab) {
    setTab(next);
    setValidationError(null);
    setNotice(null);
    setCode("");
    setName("");
    setAccountingAccountId("");
    rotateIdempotencyKey();
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);
    setNotice(null);

    try {
      if (tab === "parties") {
        const parsed = createPartySchema.safeParse({ legalName, documentNumber, partyRole, email });
        if (!parsed.success) {
          setValidationError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
          return;
        }
        await partyMutation.mutateAsync({
          idempotencyKey,
          payload: {
            branchId: context.branchId,
            legalName: parsed.data.legalName,
            documentNumber: parsed.data.documentNumber,
            partyRole: parsed.data.partyRole,
            email: parsed.data.email || null,
          },
        });
        setLegalName("");
        setDocumentNumber("");
        setEmail("");
        rotateIdempotencyKey();
        setNotice("Participante cadastrado.");
        return;
      }

      if (tab === "categories") {
        const parsed = createCategorySchema.safeParse({
          code,
          name,
          kind: categoryKind,
          accountingAccountId,
        });
        if (!parsed.success) {
          setValidationError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
          return;
        }
        await categoryMutation.mutateAsync({
          idempotencyKey,
          payload: {
            branchId: context.branchId,
            code: parsed.data.code.toUpperCase(),
            name: parsed.data.name,
            kind: parsed.data.kind,
            accountingAccountId: parsed.data.accountingAccountId || null,
          },
        });
        setCode("");
        setName("");
        setAccountingAccountId("");
        rotateIdempotencyKey();
        setNotice("Categoria cadastrada.");
        return;
      }

      if (tab === "costCenters") {
        const parsed = createCostCenterSchema.safeParse({ code, name });
        if (!parsed.success) {
          setValidationError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
          return;
        }
        await costCenterMutation.mutateAsync({
          idempotencyKey,
          payload: {
            branchId: context.branchId,
            code: parsed.data.code.toUpperCase(),
            name: parsed.data.name,
          },
        });
        setCode("");
        setName("");
        rotateIdempotencyKey();
        setNotice("Centro de custo cadastrado.");
        return;
      }

      const parsed = createFinancialAccountSchema.safeParse({
        code,
        name,
        type: accountType,
        accountingAccountId,
      });
      if (!parsed.success) {
        setValidationError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
        return;
      }
      await accountMutation.mutateAsync({
        idempotencyKey,
        payload: {
          branchId: context.branchId,
          code: parsed.data.code.toUpperCase(),
          name: parsed.data.name,
          type: parsed.data.type,
          currencyCode: "BRL",
          accountingAccountId: parsed.data.accountingAccountId || null,
        },
      });
      setCode("");
      setName("");
      setAccountingAccountId("");
      rotateIdempotencyKey();
      setNotice("Conta financeira cadastrada.");
    } catch {
      // Erro exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="catalogs-title">
      <div className="clz-modal" style={{ maxWidth: "720px" }}>
        <div className="clz-modal-header">
          <h2 id="catalogs-title" className="serif-heading" style={{ margin: 0 }}>
            Catálogos financeiros
          </h2>
          <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
            Fechar
          </button>
        </div>

        <div className="clz-tabs" role="tablist" aria-label="Tipos de catálogo">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "parties"}
            className={`clz-tab ${tab === "parties" ? "is-active" : ""}`}
            onClick={() => switchTab("parties")}
          >
            Participantes ({parties.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "categories"}
            className={`clz-tab ${tab === "categories" ? "is-active" : ""}`}
            onClick={() => switchTab("categories")}
          >
            Categorias ({categories.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "costCenters"}
            className={`clz-tab ${tab === "costCenters" ? "is-active" : ""}`}
            onClick={() => switchTab("costCenters")}
          >
            Centros de custo ({costCenters.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "accounts"}
            className={`clz-tab ${tab === "accounts" ? "is-active" : ""}`}
            onClick={() => switchTab("accounts")}
          >
            Contas ({accounts.length})
          </button>
        </div>

        {notice ? <div className="clz-alert clz-alert-success">{notice}</div> : null}
        {validationError ? (
          <div role="alert" className="clz-alert clz-alert-error">
            {validationError}
          </div>
        ) : null}
        <ProblemAlert error={activeError} />

        {canWrite ? (
          <form onSubmit={(e) => void handleCreate(e)} className="clz-form" style={{ marginTop: "0.75rem" }}>
            {tab === "parties" ? (
              <div className="clz-form-row">
                <label className="clz-field">
                  <span>Razão social / Nome</span>
                  <input
                    type="text"
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    required
                  />
                </label>
                <label className="clz-field">
                  <span>CPF / CNPJ</span>
                  <input
                    type="text"
                    value={documentNumber}
                    onChange={(e) => setDocumentNumber(e.target.value)}
                    required
                  />
                </label>
                <label className="clz-field">
                  <span>Papel</span>
                  <select value={partyRole} onChange={(e) => setPartyRole(e.target.value as PartyRole)}>
                    <option value="SUPPLIER">Fornecedor</option>
                    <option value="CUSTOMER">Cliente</option>
                    <option value="BOTH">Ambos</option>
                    <option value="OTHER">Outro</option>
                  </select>
                </label>
                <label className="clz-field">
                  <span>E-mail (opcional)</span>
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </label>
              </div>
            ) : (
              <div className="clz-form-row">
                <label className="clz-field">
                  <span>Código</span>
                  <input type="text" value={code} onChange={(e) => setCode(e.target.value)} required />
                </label>
                <label className="clz-field">
                  <span>Nome</span>
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} required />
                </label>
                {tab === "categories" ? (
                  <label className="clz-field">
                    <span>Natureza</span>
                    <select
                      value={categoryKind}
                      onChange={(e) => setCategoryKind(e.target.value as CategoryKind)}
                    >
                      <option value="EXPENSE">Despesa</option>
                      <option value="REVENUE">Receita</option>
                      <option value="BOTH">Ambos</option>
                    </select>
                  </label>
                ) : null}
                {tab === "accounts" ? (
                  <label className="clz-field">
                    <span>Tipo de conta</span>
                    <select
                      value={accountType}
                      onChange={(e) => setAccountType(e.target.value as FinancialAccountType)}
                    >
                      <option value="CHECKING">Conta Corrente</option>
                      <option value="CASH">Caixa</option>
                      <option value="SAVINGS">Poupança</option>
                      <option value="PAYMENT">Conta Pagamento</option>
                      <option value="OTHER">Outro</option>
                    </select>
                  </label>
                ) : null}
                {(tab === "categories" || tab === "accounts") &&
                canViewAccountingAccounts &&
                !accountingAccountsQuery.isError ? (
                  <label className="clz-field">
                    <span>Conta contábil vinculada (opcional)</span>
                    <select
                      aria-label="Conta contábil vinculada"
                      value={accountingAccountId}
                      onChange={(e) => {
                        setAccountingAccountId(e.target.value);
                        rotateIdempotencyKey();
                      }}
                    >
                      <option value="">Sem vínculo contábil</option>
                      {postingAccountingAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} — {acc.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            )}
            <div className="clz-modal-actions">
              <button type="submit" className="clz-btn clz-btn-primary" disabled={isSubmitting}>
                {isSubmitting ? "Cadastrando..." : "Cadastrar"}
              </button>
            </div>
          </form>
        ) : (
          <p className="clz-muted" style={{ marginTop: "0.75rem" }}>
            Modo somente leitura para catálogos (sem permissão <code>catalog.write</code>).
          </p>
        )}

        <ul className="clz-list" style={{ marginTop: "1rem", maxHeight: "220px", overflowY: "auto" }}>
          {tab === "parties" &&
            parties.map((p) => (
              <li key={p.id} className="clz-list-item">
                <span>
                  <strong>{p.tradeName || p.legalName}</strong>
                  {p.documentNumber ? ` (${p.documentNumber})` : ""}
                </span>
                <span className="clz-muted">{p.partyRole}</span>
              </li>
            ))}
          {tab === "categories" &&
            categories.map((c) => (
              <li key={c.id} className="clz-list-item">
                <span>
                  <strong>{c.code}</strong> — {c.name}
                </span>
                <span className="clz-muted">{c.kind}</span>
              </li>
            ))}
          {tab === "costCenters" &&
            costCenters.map((cc) => (
              <li key={cc.id} className="clz-list-item">
                <span>
                  <strong>{cc.code}</strong> — {cc.name}
                </span>
                <span className="clz-muted">{cc.status}</span>
              </li>
            ))}
          {tab === "accounts" &&
            accounts.map((a) => (
              <li key={a.id} className="clz-list-item">
                <span>
                  <strong>{a.code}</strong> — {a.name}
                </span>
                <span className="clz-muted">{a.type}</span>
              </li>
            ))}
        </ul>
      </div>
    </div>
  );
}
