import React, { useMemo, useState } from "react";
import { todayManausIsoDate } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { toCanonicalMoneyString } from "@/shared/utils/money";
import { createFinancialRecordSchema } from "../schemas";
import { useCreateFinancialRecord } from "../use-financial-queries";
import type {
  CostCenterView,
  FinancialCategoryView,
  FinancialContextKey,
  FinancialRecordType,
  PartyView,
} from "../types";
import { ProblemAlert } from "./ProblemAlert";

interface CreateFinancialRecordModalProps {
  context: FinancialContextKey;
  canWritePayables?: boolean;
  canWriteReceivables?: boolean;
  parties: PartyView[];
  categories: FinancialCategoryView[];
  costCenters: CostCenterView[];
  onClose: () => void;
  onCreated: (message: string) => void;
}

export function CreateFinancialRecordModal({
  context,
  canWritePayables = true,
  canWriteReceivables = true,
  parties,
  categories,
  costCenters,
  onClose,
  onCreated,
}: CreateFinancialRecordModalProps) {
  const today = todayManausIsoDate();
  const initialRecordType: FinancialRecordType = canWritePayables ? "PAYABLE" : "RECEIVABLE";
  const [recordType, setRecordType] = useState<FinancialRecordType>(initialRecordType);
  const [partyId, setPartyId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [costCenterId, setCostCenterId] = useState("");
  const [description, setDescription] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [issueDate, setIssueDate] = useState(today);
  const [competenceDate, setCompetenceDate] = useState(today);
  const [dueDate, setDueDate] = useState(today);
  const [principalAmount, setPrincipalAmount] = useState("");
  const [discountAmount, setDiscountAmount] = useState("");
  const [interestAmount, setInterestAmount] = useState("");
  const [fineAmount, setFineAmount] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("fin-rec"));

  const rotateIdempotencyKey = () => setIdempotencyKey(createIdempotencyKey("fin-rec"));

  const mutation = useCreateFinancialRecord(context);

  const filteredParties = useMemo(() => {
    const expectedRole = recordType === "PAYABLE" ? "SUPPLIER" : "CUSTOMER";
    return parties.filter(
      (p) =>
        (p.branchId === null || p.branchId === context.branchId) &&
        (p.partyRole === expectedRole || p.partyRole === "BOTH" || p.partyRole === "OTHER"),
    );
  }, [parties, recordType, context.branchId]);

  const filteredCategories = useMemo(() => {
    const expectedDirection = recordType === "PAYABLE" ? "PAYABLE" : "RECEIVABLE";
    return categories.filter(
      (c) =>
        (c.branchId === null || c.branchId === context.branchId) &&
        (c.direction === expectedDirection || c.direction === "BOTH"),
    );
  }, [categories, recordType, context.branchId]);

  const filteredCostCenters = useMemo(
    () => costCenters.filter((cc) => cc.branchId === null || cc.branchId === context.branchId),
    [costCenters, context.branchId],
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);

    const parsed = createFinancialRecordSchema.safeParse({
      recordType,
      partyId,
      categoryId,
      costCenterId,
      description,
      documentNumber,
      issueDate,
      competenceDate,
      dueDate,
      principalAmount,
      discountAmount,
      interestAmount,
      fineAmount,
    });

    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Verifique os campos informados.");
      return;
    }

    const data = parsed.data;
    const canonicalPrincipal = toCanonicalMoneyString(data.principalAmount);
    if (!canonicalPrincipal) {
      setValidationError("Valor principal inválido.");
      return;
    }

    try {
      await mutation.mutateAsync({
        idempotencyKey,
        payload: {
          branchId: context.branchId,
          partyId: data.partyId,
          categoryId: data.categoryId,
          costCenterId: data.costCenterId || null,
          recordType: data.recordType,
          description: data.description,
          documentNumber: data.documentNumber || null,
          issueDate: data.issueDate,
          competenceDate: data.competenceDate || data.issueDate,
          dueDate: data.dueDate,
          principalAmount: canonicalPrincipal,
          discountAmount: data.discountAmount ? toCanonicalMoneyString(data.discountAmount) : null,
          interestAmount: data.interestAmount ? toCanonicalMoneyString(data.interestAmount) : null,
          fineAmount: data.fineAmount ? toCanonicalMoneyString(data.fineAmount) : null,
          currencyCode: "BRL",
        },
      });
      onCreated("Título financeiro criado com sucesso.");
      onClose();
    } catch {
      // Erro exibido via mutation.error (ProblemAlert)
    }
  }

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="create-record-title">
      <div className="clz-modal">
        <div className="clz-modal-header">
          <h2 id="create-record-title" className="serif-heading" style={{ margin: 0 }}>
            Novo título financeiro
          </h2>
          <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose} aria-label="Fechar">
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
              <span>Tipo de título</span>
              <select
                aria-label="Tipo de título"
                value={recordType}
                onChange={(e) => {
                  setRecordType(e.target.value as FinancialRecordType);
                  setPartyId("");
                  setCategoryId("");
                  rotateIdempotencyKey();
                }}
              >
                {canWritePayables ? <option value="PAYABLE">Conta a Pagar (PAYABLE)</option> : null}
                {canWriteReceivables ? (
                  <option value="RECEIVABLE">Conta a Receber (RECEIVABLE)</option>
                ) : null}
              </select>
            </label>

            <label className="clz-field">
              <span>Documento / NF</span>
              <input
                type="text"
                aria-label="Documento / NF"
                value={documentNumber}
                onChange={(e) => {
                  setDocumentNumber(e.target.value);
                  rotateIdempotencyKey();
                }}
                placeholder="Ex.: NF-1042"
              />
            </label>
          </div>

          <label className="clz-field">
            <span>Descrição</span>
            <input
              type="text"
              aria-label="Descrição"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                rotateIdempotencyKey();
              }}
              placeholder="Ex.: Honorários contábeis competência novembro"
              required
            />
          </label>

          <div className="clz-form-row">
            <label className="clz-field">
              <span>Participante</span>
              <select
                aria-label="Participante"
                value={partyId}
                onChange={(e) => {
                  setPartyId(e.target.value);
                  rotateIdempotencyKey();
                }}
                required
              >
                <option value="">Selecione...</option>
                {filteredParties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.tradeName || p.legalName}
                    {p.documentNumber ? ` (${p.documentNumber})` : ""}
                  </option>
                ))}
              </select>
            </label>

            <label className="clz-field">
              <span>Categoria financeira</span>
              <select
                aria-label="Categoria financeira"
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  rotateIdempotencyKey();
                }}
                required
              >
                <option value="">Selecione...</option>
                {filteredCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="clz-field">
            <span>Centro de custo (opcional)</span>
            <select
              aria-label="Centro de custo"
              value={costCenterId}
              onChange={(e) => setCostCenterId(e.target.value)}
            >
              <option value="">Nenhum</option>
              {filteredCostCenters.map((cc) => (
                <option key={cc.id} value={cc.id}>
                  {cc.code} — {cc.name}
                </option>
              ))}
            </select>
          </label>

          <div className="clz-form-row-3">
            <label className="clz-field">
              <span>Emissão</span>
              <input
                type="date"
                aria-label="Data de emissão"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                required
              />
            </label>

            <label className="clz-field">
              <span>Competência</span>
              <input
                type="date"
                aria-label="Data de competência"
                value={competenceDate}
                onChange={(e) => setCompetenceDate(e.target.value)}
              />
            </label>

            <label className="clz-field">
              <span>Vencimento</span>
              <input
                type="date"
                aria-label="Data de vencimento"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                required
              />
            </label>
          </div>

          <div className="clz-form-row">
            <label className="clz-field">
              <span>Valor principal (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Valor principal"
                value={principalAmount}
                onChange={(e) => {
                  setPrincipalAmount(e.target.value);
                  rotateIdempotencyKey();
                }}
                placeholder="1500.00"
                required
              />
            </label>

            <label className="clz-field">
              <span>Desconto (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Desconto"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                placeholder="0.00"
              />
            </label>
          </div>

          <div className="clz-form-row">
            <label className="clz-field">
              <span>Juros (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Juros"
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
                aria-label="Multa"
                value={fineAmount}
                onChange={(e) => setFineAmount(e.target.value)}
                placeholder="0.00"
              />
            </label>
          </div>

          <div className="clz-modal-actions">
            <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="clz-btn clz-btn-primary" disabled={mutation.isPending}>
              {mutation.isPending ? "Salvando..." : "Criar título"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
