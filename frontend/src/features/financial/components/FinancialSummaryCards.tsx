import { formatLocalDatePtBr } from "@/shared/utils/date";
import { formatMoneyPtBr } from "@/shared/utils/money";
import type { FinancialSummaryView } from "../types";

interface FinancialSummaryCardsProps {
  summary: FinancialSummaryView | undefined;
  isLoading: boolean;
}

export function FinancialSummaryCards({ summary, isLoading }: FinancialSummaryCardsProps) {
  if (isLoading) {
    return (
      <section aria-label="Sumário financeiro" className="clz-kpi-grid">
        <div className="clz-card clz-kpi-card">Carregando indicadores...</div>
      </section>
    );
  }

  if (!summary) return null;

  return (
    <section aria-label="Sumário financeiro" className="clz-kpi-grid">
      <article className="clz-card clz-kpi-card">
        <span className="clz-kpi-label">A pagar em aberto</span>
        <strong className="clz-kpi-value">{formatMoneyPtBr(summary.openPayables)}</strong>
        <span className="clz-kpi-sub">
          Vencido: {formatMoneyPtBr(summary.overduePayables)}
        </span>
      </article>

      <article className="clz-card clz-kpi-card">
        <span className="clz-kpi-label">A receber em aberto</span>
        <strong className="clz-kpi-value">{formatMoneyPtBr(summary.openReceivables)}</strong>
        <span className="clz-kpi-sub">
          Vencido: {formatMoneyPtBr(summary.overdueReceivables)}
        </span>
      </article>

      <article className="clz-card clz-kpi-card">
        <span className="clz-kpi-label">Liquidado (Pagar / Receber)</span>
        <strong className="clz-kpi-value" style={{ fontSize: "1.1rem" }}>
          {formatMoneyPtBr(summary.settledPayables)} / {formatMoneyPtBr(summary.settledReceivables)}
        </strong>
        <span className="clz-kpi-sub">
          Ref. Manaus: {formatLocalDatePtBr(summary.referenceDateManaus)}
        </span>
      </article>

      <article className="clz-card clz-kpi-card clz-kpi-highlight">
        <span className="clz-kpi-label">Saldo líquido projetado</span>
        <strong className="clz-kpi-value">{formatMoneyPtBr(summary.projectedNetBalance)}</strong>
        <span className="clz-kpi-sub">Base: títulos em aberto</span>
      </article>
    </section>
  );
}
