package br.com.mouraoclareza.accounting.presentation;

import br.com.mouraoclareza.accounting.application.AccountingReportsService;
import br.com.mouraoclareza.accounting.application.AccountingService;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingAccountView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingPeriodListResponse;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingPeriodView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CloseAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateAccountingAccountRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntryDetailView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntrySummaryView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReopenAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReverseJournalEntryRequest;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.AccountingPostingSettingsView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.DreReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.GeneralLedgerReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.TrialBalanceReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.UpsertAccountingPostingSettingsRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.shared.domain.DomainIds;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.IdempotentResult;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.UUID;

/**
 * Controller REST do Motor Contábil de Partidas Dobradas (/api/v1/accounting/*).
 * Propaga o header Idempotency-Replayed em todas as mutações POST (ADR-004, ADR-006).
 */
@RestController
@RequestMapping("/api/v1/accounting")
public class AccountingController {

    private static final String IDEMPOTENCY_REPLAYED_HEADER = "Idempotency-Replayed";

    private final AccountingService accountingService;
    private final AccountingReportsService accountingReportsService;

    public AccountingController(
            AccountingService accountingService,
            AccountingReportsService accountingReportsService
    ) {
        this.accountingService = accountingService;
        this.accountingReportsService = accountingReportsService;
    }

    @GetMapping("/accounts")
    public ResponseEntity<CursorPageResponse<AccountingAccountView>> listAccounts(
            @RequestParam(value = "accountType", required = false) String accountType,
            @RequestParam(value = "isPosting", required = false) Boolean isPosting,
            @RequestParam(value = "includeInactive", defaultValue = "false") boolean includeInactive,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "25") int limit
    ) {
        return ResponseEntity.ok(accountingService.listAccounts(accountType, isPosting, includeInactive, cursor, limit));
    }

    @PostMapping("/accounts")
    public ResponseEntity<AccountingAccountView> createAccount(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody CreateAccountingAccountRequest request
    ) {
        IdempotentResult<AccountingAccountView> result = accountingService.createAccount(idempotencyKey, request);
        return ResponseEntity.status(result.status())
                .header(IDEMPOTENCY_REPLAYED_HEADER, Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/accounts/{id}")
    public ResponseEntity<AccountingAccountView> getAccountById(@PathVariable("id") String rawId) {
        UUID accountId = DomainIds.parseUuid(rawId, "id", "INVALID_ACCOUNT_ID");
        return ResponseEntity.ok(accountingService.getAccountById(accountId));
    }

    @GetMapping("/entries")
    public ResponseEntity<CursorPageResponse<JournalEntrySummaryView>> listEntries(
            @RequestParam(value = "fromDate", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(value = "toDate", required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "sourceType", required = false) String sourceType,
            @RequestParam(value = "sourceId", required = false) String rawSourceId,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "25") int limit
    ) {
        UUID sourceId = rawSourceId == null || rawSourceId.isBlank()
                ? null
                : DomainIds.parseUuid(rawSourceId, "sourceId", "INVALID_SOURCE_ID");
        return ResponseEntity.ok(accountingService.listEntries(fromDate, toDate, status, sourceType, sourceId, cursor, limit));
    }

    @PostMapping("/entries")
    public ResponseEntity<JournalEntryDetailView> createEntry(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody CreateJournalEntryRequest request
    ) {
        IdempotentResult<JournalEntryDetailView> result = accountingService.createEntry(idempotencyKey, request);
        return ResponseEntity.status(result.status())
                .header(IDEMPOTENCY_REPLAYED_HEADER, Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/entries/{id}")
    public ResponseEntity<JournalEntryDetailView> getEntryById(@PathVariable("id") String rawId) {
        UUID entryId = DomainIds.parseUuid(rawId, "id", "INVALID_JOURNAL_ENTRY_ID");
        return ResponseEntity.ok(accountingService.getEntryById(entryId));
    }

    @PostMapping("/entries/{id}/post")
    public ResponseEntity<JournalEntryDetailView> postEntry(
            @PathVariable("id") String rawId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey
    ) {
        UUID entryId = DomainIds.parseUuid(rawId, "id", "INVALID_JOURNAL_ENTRY_ID");
        IdempotentResult<JournalEntryDetailView> result = accountingService.postEntry(entryId, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header(IDEMPOTENCY_REPLAYED_HEADER, Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @PostMapping("/entries/{id}/reverse")
    public ResponseEntity<JournalEntryDetailView> reverseEntry(
            @PathVariable("id") String rawId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody ReverseJournalEntryRequest request
    ) {
        UUID entryId = DomainIds.parseUuid(rawId, "id", "INVALID_JOURNAL_ENTRY_ID");
        IdempotentResult<JournalEntryDetailView> result = accountingService.reverseEntry(entryId, idempotencyKey, request);
        return ResponseEntity.status(result.status())
                .header(IDEMPOTENCY_REPLAYED_HEADER, Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/periods")
    public ResponseEntity<AccountingPeriodListResponse> listPeriods(
            @RequestParam(value = "year", required = false) Integer year,
            @RequestParam(value = "status", required = false) String status
    ) {
        return ResponseEntity.ok(accountingService.listPeriods(year, status));
    }

    @PostMapping("/periods/{year}/{month}/close")
    public ResponseEntity<AccountingPeriodView> closePeriod(
            @PathVariable("year") int year,
            @PathVariable("month") int month,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CloseAccountingPeriodRequest request
    ) {
        IdempotentResult<AccountingPeriodView> result = accountingService.closePeriod(year, month, idempotencyKey, request);
        return ResponseEntity.status(result.status())
                .header(IDEMPOTENCY_REPLAYED_HEADER, Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @PostMapping("/periods/{year}/{month}/reopen")
    public ResponseEntity<AccountingPeriodView> reopenPeriod(
            @PathVariable("year") int year,
            @PathVariable("month") int month,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody ReopenAccountingPeriodRequest request
    ) {
        IdempotentResult<AccountingPeriodView> result = accountingService.reopenPeriod(year, month, idempotencyKey, request);
        return ResponseEntity.status(result.status())
                .header(IDEMPOTENCY_REPLAYED_HEADER, Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/posting-settings")
    public ResponseEntity<AccountingPostingSettingsView> getPostingSettings() {
        return ResponseEntity.ok(accountingReportsService.getPostingSettings());
    }

    @PutMapping("/posting-settings")
    public ResponseEntity<AccountingPostingSettingsView> upsertPostingSettings(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody UpsertAccountingPostingSettingsRequest request
    ) {
        IdempotentResult<AccountingPostingSettingsView> result = accountingReportsService.upsertPostingSettings(idempotencyKey, request);
        return ResponseEntity.status(result.status())
                .header(IDEMPOTENCY_REPLAYED_HEADER, Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/reports/trial-balance")
    public ResponseEntity<TrialBalanceReportView> getTrialBalance(
            @RequestParam("fromDate") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam("toDate") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @RequestParam(value = "branchId", required = false) String rawBranchId,
            @RequestParam(value = "includeZeroBalance", defaultValue = "false") boolean includeZeroBalance
    ) {
        UUID branchId = rawBranchId == null || rawBranchId.isBlank()
                ? null
                : DomainIds.parseUuid(rawBranchId, "branchId", "INVALID_BRANCH_ID");
        return ResponseEntity.ok(accountingReportsService.getTrialBalance(fromDate, toDate, branchId, includeZeroBalance));
    }

    @GetMapping("/reports/general-ledger")
    public ResponseEntity<GeneralLedgerReportView> getGeneralLedger(
            @RequestParam("accountId") String rawAccountId,
            @RequestParam("fromDate") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam("toDate") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @RequestParam(value = "branchId", required = false) String rawBranchId,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "25") int limit
    ) {
        UUID accountId = DomainIds.parseUuid(rawAccountId, "accountId", "INVALID_ACCOUNT_ID");
        UUID branchId = rawBranchId == null || rawBranchId.isBlank()
                ? null
                : DomainIds.parseUuid(rawBranchId, "branchId", "INVALID_BRANCH_ID");
        return ResponseEntity.ok(accountingReportsService.getGeneralLedger(accountId, fromDate, toDate, branchId, cursor, limit));
    }

    @GetMapping("/reports/dre")
    public ResponseEntity<DreReportView> getDre(
            @RequestParam("fromDate") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam("toDate") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @RequestParam(value = "branchId", required = false) String rawBranchId,
            @RequestParam(value = "includeEntryIds", defaultValue = "true") boolean includeEntryIds
    ) {
        UUID branchId = rawBranchId == null || rawBranchId.isBlank()
                ? null
                : DomainIds.parseUuid(rawBranchId, "branchId", "INVALID_BRANCH_ID");
        return ResponseEntity.ok(accountingReportsService.getDre(fromDate, toDate, branchId, includeEntryIds));
    }
}
