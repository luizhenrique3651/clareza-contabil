import { ArrowDownCircle, ArrowUpCircle, CheckCircle2, Scale } from "lucide-react";
import { SkeletonBlock } from "@/shared/components/SkeletonBlock";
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
      <section aria-label="Sumário financeiro" aria-busy="true" className="clz-kpi-grid">
        {[1, 2, 3, 4].map((item) => (
          <article key={item} className="clz-card clz-kpi-card">
            <SkeletonBlock lines={3} />
          </article>
        ))}
      </section>
    );
  }

  if (!summary) return null;

  return (
    <section aria-label="Sumário financeiro" className="clz-kpi-grid">
      <article className="clz-card clz-kpi-card">
        <div className="clz-kpi-header">
          <span className="clz-kpi-label">A pagar em aberto</span>
          <ArrowUpCircle size={18} color="var(--status-danger-text)" aria-hidden="true" />
        </div>
        <strong className="clz-kpi-value">{formatMoneyPtBr(summary.openPayables)}</strong>
        <span className="clz-kpi-sub">
          Vencido: {formatMoneyPtBr(summary.overduePayables)}
        </span>
      </article>

      <article className="clz-card clz-kpi-card">
        <div className="clz-kpi-header">
          <span className="clz-kpi-label">A receber em aberto</span>
          <ArrowDownCircle size={18} color="var(--status-success-text)" aria-hidden="true" />
        </div>
        <strong className="clz-kpi-value">{formatMoneyPtBr(summary.openReceivables)}</strong>
        <span className="clz-kpi-sub">
          Vencido: {formatMoneyPtBr(summary.overdueReceivables)}
        </span>
      </article>

      <article className="clz-card clz-kpi-card">
        <div className="clz-kpi-header">
          <span className="clz-kpi-label">Liquidado (Pagar / Receber)</span>
          <CheckCircle2 size={18} color="var(--clz-accent)" aria-hidden="true" />
        </div>
        <strong className="clz-kpi-value" style={{ fontSize: "1.1rem" }}>
          {formatMoneyPtBr(summary.settledPayables)} / {formatMoneyPtBr(summary.settledReceivables)}
        </strong>
        <span className="clz-kpi-sub">
          Ref. Manaus: {formatLocalDatePtBr(summary.referenceDateManaus)}
        </span>
      </article>

      <article className="clz-card clz-kpi-card clz-kpi-highlight">
        <div className="clz-kpi-header">
          <span className="clz-kpi-label">Saldo líquido projetado</span>
          <Scale size={18} color="var(--clz-accent)" aria-hidden="true" />
        </div>
        <strong className="clz-kpi-value">{formatMoneyPtBr(summary.projectedNetBalance)}</strong>
        <span className="clz-kpi-sub">Base: títulos em aberto</span>
      </article>
    </section>
  );
}
