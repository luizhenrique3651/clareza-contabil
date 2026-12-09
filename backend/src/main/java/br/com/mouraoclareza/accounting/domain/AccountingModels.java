package br.com.mouraoclareza.accounting.domain;

import br.com.mouraoclareza.shared.domain.Money;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Modelos de domínio e transferência para o Motor Contábil de Partidas Dobradas (CLZ-020 / ADR-004).
 */
public final class AccountingModels {

    private AccountingModels() {
    }

    public record AccountingAccountView(
            UUID id,
            UUID tenantId,
            UUID companyId,
            UUID parentId,
            String code,
            String name,
            String accountType,
            String normalSide,
            String dreGroup,
            boolean isPosting,
            boolean isActive,
            Instant createdAt
    ) {
    }

    public record CreateAccountingAccountRequest(
            UUID parentId,
            String code,
            String name,
            String accountType,
            String normalSide,
            String dreGroup,
            Boolean isPosting
    ) {
    }

    public record JournalEntryLineView(
            UUID id,
            int lineNumber,
            UUID accountId,
            String accountCode,
            String accountName,
            UUID costCenterId,
            String costCenterCode,
            String description,
            Money debit,
            Money credit
    ) {
    }

    public record JournalEntrySummaryView(
            UUID id,
            UUID tenantId,
            UUID companyId,
            UUID branchId,
            String entryNumber,
            LocalDate entryDate,
            String description,
            String sourceType,
            UUID sourceId,
            String status,
            Instant postedAt,
            UUID reversesEntryId,
            Money totalDebit,
            Money totalCredit,
            int lineCount,
            UUID createdById,
            Instant createdAt
    ) {
    }

    public record JournalEntryDetailView(
            UUID id,
            UUID tenantId,
            UUID companyId,
            UUID branchId,
            String entryNumber,
            LocalDate entryDate,
            String description,
            String sourceType,
            UUID sourceId,
            String status,
            Instant postedAt,
            UUID reversesEntryId,
            Money totalDebit,
            Money totalCredit,
            int lineCount,
            UUID createdById,
            Instant createdAt,
            List<JournalEntryLineView> lines
    ) {
    }

    public record CreateJournalEntryLineRequest(
            UUID accountId,
            UUID costCenterId,
            String description,
            String debit,
            String credit
    ) {
    }

    public record CreateJournalEntryRequest(
            UUID branchId,
            String entryNumber,
            LocalDate entryDate,
            String description,
            String sourceType,
            UUID sourceId,
            Boolean postImmediately,
            List<CreateJournalEntryLineRequest> lines
    ) {
    }

    public record ReverseJournalEntryRequest(
            String reason,
            LocalDate reversalDate,
            String entryNumber
    ) {
    }

    public record AccountingPeriodView(
            UUID id,
            UUID tenantId,
            UUID companyId,
            int year,
            int month,
            String status,
            Instant closedAt,
            UUID closedById,
            Instant reopenedAt,
            UUID reopenedById,
            String reopenReason,
            Instant updatedAt
    ) {
    }

    public record AccountingPeriodListResponse(
            List<AccountingPeriodView> items
    ) {
    }

    public record CloseAccountingPeriodRequest(
            String note
    ) {
    }

    public record ReopenAccountingPeriodRequest(
            String reason
    ) {
    }
}
