package br.com.mouraoclareza.accounting.domain;

import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingAccountView;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.PageInfo;
import br.com.mouraoclareza.shared.domain.Money;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Modelos de transferência para Configurações de Contabilização Automática (CLZ-021)
 * e Relatórios Contábeis Derivados (CLZ-022 / ADR-004 §2.2).
 */
public final class AccountingReportModels {

    private AccountingReportModels() {
    }

    public record AccountingPostingSettingsView(
            UUID companyId,
            boolean autoPostingEnabled,
            String regime,
            UUID payablesControlAccountId,
            UUID receivablesControlAccountId,
            UUID interestExpenseAccountId,
            UUID interestRevenueAccountId,
            UUID discountReceivedAccountId,
            UUID discountGrantedAccountId,
            Instant updatedAt
    ) {
    }

    public record UpsertAccountingPostingSettingsRequest(
            Boolean autoPostingEnabled,
            String regime,
            UUID payablesControlAccountId,
            UUID receivablesControlAccountId,
            UUID interestExpenseAccountId,
            UUID interestRevenueAccountId,
            UUID discountReceivedAccountId,
            UUID discountGrantedAccountId
    ) {
    }

    public record TrialBalanceRowView(
            UUID accountId,
            String accountCode,
            String accountName,
            String accountType,
            String normalSide,
            boolean isPosting,
            UUID parentId,
            Money openingBalance,
            String openingSide,
            Money periodDebit,
            Money periodCredit,
            Money closingBalance,
            String closingSide
    ) {
    }

    public record TrialBalanceReportView(
            UUID companyId,
            UUID branchId,
            LocalDate fromDate,
            LocalDate toDate,
            Instant generatedAt,
            String dataSource,
            boolean isBalanced,
            Money totalOpeningDebit,
            Money totalOpeningCredit,
            Money totalPeriodDebit,
            Money totalPeriodCredit,
            Money totalClosingDebit,
            Money totalClosingCredit,
            List<TrialBalanceRowView> rows
    ) {
    }

    public record GeneralLedgerMovementView(
            UUID lineId,
            UUID journalEntryId,
            String entryNumber,
            LocalDate entryDate,
            String entryStatus,
            String sourceType,
            UUID sourceId,
            UUID reversesEntryId,
            int lineNumber,
            String description,
            String costCenterCode,
            Money debit,
            Money credit,
            Money runningBalance,
            String runningSide
    ) {
    }

    public record GeneralLedgerReportView(
            UUID companyId,
            UUID branchId,
            AccountingAccountView account,
            LocalDate fromDate,
            LocalDate toDate,
            Instant generatedAt,
            String dataSource,
            Money openingBalance,
            String openingSide,
            Money totalDebit,
            Money totalCredit,
            Money closingBalance,
            String closingSide,
            List<GeneralLedgerMovementView> items,
            PageInfo pageInfo
    ) {
    }

    public record DreAccountBreakdownView(
            UUID accountId,
            String accountCode,
            String accountName,
            Money amount,
            List<UUID> journalEntryIds
    ) {
    }

    public record DreSectionView(
            String code,
            String label,
            String kind,
            String sign,
            Money amount,
            List<DreAccountBreakdownView> accounts,
            List<UUID> journalEntryIds
    ) {
    }

    public record DreReportView(
            UUID companyId,
            UUID branchId,
            LocalDate fromDate,
            LocalDate toDate,
            Instant generatedAt,
            String dataSource,
            Money grossRevenue,
            Money revenueDeductions,
            Money netRevenue,
            Money cogs,
            Money grossProfit,
            Money operatingExpenses,
            Money operatingIncome,
            Money financialRevenue,
            Money financialExpense,
            Money financialResult,
            Money ebt,
            Money incomeTax,
            Money netIncome,
            String netMarginPercent,
            List<DreSectionView> sections
    ) {
    }
}
