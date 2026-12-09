import React, { useMemo, useRef, useState } from "react";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { todayManausIsoDate } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import { formatMoneyPtBr, parseMoneyToUnits, toCanonicalMoneyString } from "@/shared/utils/money";
import { createJournalEntrySchema } from "../schemas";
import type { AccountingAccountView, AccountingContextKey } from "../types";
import { useCreateJournalEntry } from "../use-accounting-queries";

interface EntryLineDraft {
  key: string;
  accountId: string;
  description: string;
  debit: string;
  credit: string;
}

interface CreateJournalEntryModalProps {
  context: AccountingContextKey;
  accounts: AccountingAccountView[];
  onClose: () => void;
  onCreated: (message: string) => void;
}

function unitsToCanonicalString(units: bigint): string {
  const abs = units < 0n ? -units : units;
  const intPart = String(abs / 10_000n);
  const fracPart = String(abs % 10_000n).padStart(4, "0");
  return `${units < 0n ? "-" : ""}${intPart}.${fracPart}`;
}

export function CreateJournalEntryModal({
  context,
  accounts,
  onClose,
  onCreated,
}: CreateJournalEntryModalProps) {
  const [entryDate, setEntryDate] = useState(todayManausIsoDate());
  const [description, setDescription] = useState("");
  const [postImmediately, setPostImmediately] = useState(true);
  const [lines, setLines] = useState<EntryLineDraft[]>([
    { key: "line-1", accountId: "", description: "", debit: "0.00", credit: "" },
    { key: "line-2", accountId: "", description: "", debit: "", credit: "0.00" },
  ]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey("acc-je"));

  const rotateKey = () => setIdempotencyKey(createIdempotencyKey("acc-je"));
  const mutation = useCreateJournalEntry(context);
  const activeContextRef = useRef(context);
  activeContextRef.current = context;

  const postingAccounts = useMemo(
    () => accounts.filter((a) => a.isPosting && a.isActive),
    [accounts],
  );

  // Soma exata em BigInt escala 4 (zero float/double) e valida lado único por linha
  const balance = useMemo(() => {
    let totalDebitUnits = 0n;
    let totalCreditUnits = 0n;
    let allLinesValid = lines.length >= 2;
    for (const line of lines) {
      const d = parseMoneyToUnits(line.debit.trim() || "0");
      const c = parseMoneyToUnits(line.credit.trim() || "0");
      if (d === null || c === null || d < 0n || c < 0n) {
        allLinesValid = false;
        continue;
      }
      if (!((d > 0n && c === 0n) || (c > 0n && d === 0n))) {
        allLinesValid = false;
      }
      totalDebitUnits += d;
      totalCreditUnits += c;
    }
    const diffUnits =
      totalDebitUnits >= totalCreditUnits
        ? totalDebitUnits - totalCreditUnits
        : totalCreditUnits - totalDebitUnits;
    const totalsEqual = totalDebitUnits > 0n && totalDebitUnits === totalCreditUnits;
    const isBalanced = allLinesValid && totalsEqual;
    return {
      totalDebitFormatted: formatMoneyPtBr(unitsToCanonicalString(totalDebitUnits)),
      totalCreditFormatted: formatMoneyPtBr(unitsToCanonicalString(totalCreditUnits)),
      diffFormatted: formatMoneyPtBr(unitsToCanonicalString(diffUnits)),
      isBalanced,
      totalsEqual,
    };
  }, [lines]);

  function updateLine(index: number, patch: Partial<EntryLineDraft>) {
    setLines((prev) => prev.map((l, idx) => (idx === index ? { ...l, ...patch } : l)));
    rotateKey();
  }

  function addLine() {
    setLines((prev) => [
      ...prev,
      {
        key: `line-${Date.now()}-${prev.length + 1}`,
        accountId: "",
        description: "",
        debit: "",
        credit: "",
      },
    ]);
    rotateKey();
  }

  function removeLine(index: number) {
    if (lines.length <= 2) return;
    setLines((prev) => prev.filter((_, idx) => idx !== index));
    rotateKey();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);

    const parsed = createJournalEntrySchema.safeParse({
      entryDate,
      description,
      postImmediately,
      lines: lines.map((l) => ({
        accountId: l.accountId,
        description: l.description,
        debit: l.debit.trim() || "0.0000",
        credit: l.credit.trim() || "0.0000",
      })),
    });

    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Verifique as partidas do lançamento.");
      return;
    }

    const snapshot = { ...context };
    try {
      await mutation.mutateAsync({
        idempotencyKey,
        payload: {
          branchId: context.branchId,
          entryDate: parsed.data.entryDate,
          description: parsed.data.description,
          sourceType: "MANUAL",
          postImmediately: parsed.data.postImmediately,
          lines: parsed.data.lines.map((l) => ({
            accountId: l.accountId,
            description: l.description || null,
            debit: toCanonicalMoneyString(l.debit) ?? "0.0000",
            credit: toCanonicalMoneyString(l.credit) ?? "0.0000",
          })),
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
      onCreated(
        parsed.data.postImmediately
          ? "Lançamento contábil criado e postado com sucesso."
          : "Rascunho de lançamento contábil salvo com sucesso.",
      );
      onClose();
    } catch {
      // Exibido via ProblemAlert
    }
  }

  return (
    <div className="clz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="create-je-title">
      <div className="clz-modal" style={{ maxWidth: "780px" }}>
        <div className="clz-modal-header">
          <h2 id="create-je-title" className="serif-heading" style={{ margin: 0 }}>
            Novo lançamento contábil (Partidas Dobradas)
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
              <span>Data contábil</span>
              <input
                type="date"
                aria-label="Data contábil"
                value={entryDate}
                onChange={(e) => {
                  setEntryDate(e.target.value);
                  rotateKey();
                }}
                required
              />
            </label>

            <label className="clz-field">
              <span>Descrição / Histórico</span>
              <input
                type="text"
                aria-label="Descrição do lançamento"
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  rotateKey();
                }}
                placeholder="Ex.: Integralização de capital social"
                required
              />
            </label>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.9rem" }}>
            <input
              type="checkbox"
              checked={postImmediately}
              onChange={(e) => {
                setPostImmediately(e.target.checked);
                rotateKey();
              }}
            />
            Postar imediatamente (`DRAFT → POSTED`)
          </label>

          <div
            aria-label="Barra de balanceamento de partidas dobradas"
            className={`clz-alert ${balance.isBalanced ? "clz-alert-success" : "clz-alert-info"}`}
            style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}
          >
            <span>
              Total Débito: <strong>{balance.totalDebitFormatted}</strong>
            </span>
            <span>
              Total Crédito: <strong>{balance.totalCreditFormatted}</strong>
            </span>
            <span>
              Diferença: <strong>{balance.diffFormatted}</strong>
            </span>
            <span className={`clz-badge ${balance.isBalanced ? "clz-badge-settled" : "clz-badge-overdue"}`}>
              {balance.isBalanced ? "Balanceado" : "Desbalanceado"}
            </span>
          </div>

          <div className="clz-list">
            {lines.map((line, index) => (
              <div key={line.key} className="clz-inline-panel">
                <div className="clz-form-row-3">
                  <label className="clz-field">
                    <span>Conta analítica (Linha {index + 1})</span>
                    <select
                      aria-label={`Conta da linha ${index + 1}`}
                      value={line.accountId}
                      onChange={(e) => updateLine(index, { accountId: e.target.value })}
                      required
                    >
                      <option value="">Selecione...</option>
                      {postingAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} — {acc.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="clz-field">
                    <span>Débito (R$)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Débito da linha ${index + 1}`}
                      value={line.debit}
                      onChange={(e) => updateLine(index, { debit: e.target.value })}
                      placeholder="0.00"
                    />
                  </label>

                  <label className="clz-field">
                    <span>Crédito (R$)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Crédito da linha ${index + 1}`}
                      value={line.credit}
                      onChange={(e) => updateLine(index, { credit: e.target.value })}
                      placeholder="0.00"
                    />
                  </label>
                </div>

                <div className="clz-action-bar" style={{ justifyContent: "space-between" }}>
                  <input
                    type="text"
                    aria-label={`Histórico da linha ${index + 1}`}
                    value={line.description}
                    onChange={(e) => updateLine(index, { description: e.target.value })}
                    placeholder="Complemento da partida (opcional)"
                    style={{
                      flex: 1,
                      padding: "0.35rem 0.6rem",
                      border: "1px solid var(--color-ivory-200)",
                      borderRadius: "6px",
                    }}
                  />
                  {lines.length > 2 ? (
                    <button
                      type="button"
                      className="clz-btn clz-btn-ghost"
                      onClick={() => removeLine(index)}
                    >
                      Remover linha
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <div className="clz-modal-actions" style={{ justifyContent: "space-between" }}>
            <button type="button" className="clz-btn clz-btn-ghost" onClick={addLine}>
              Adicionar linha
            </button>
            <div className="clz-action-bar">
              <button type="button" className="clz-btn clz-btn-ghost" onClick={onClose}>
                Cancelar
              </button>
              <button
                type="submit"
                className="clz-btn clz-btn-primary"
                disabled={mutation.isPending || !balance.totalsEqual}
              >
                {mutation.isPending ? "Salvando..." : "Salvar lançamento"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
