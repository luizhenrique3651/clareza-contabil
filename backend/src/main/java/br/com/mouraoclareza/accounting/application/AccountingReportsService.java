package br.com.mouraoclareza.accounting.application;

import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingAccountView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.AccountingPostingSettingsView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.DreAccountBreakdownView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.DreReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.DreSectionView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.GeneralLedgerMovementView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.GeneralLedgerReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.TrialBalanceReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.TrialBalanceRowView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.UpsertAccountingPostingSettingsRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.PageInfo;
import br.com.mouraoclareza.shared.audit.AuditTrailService;
import br.com.mouraoclareza.shared.domain.Money;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import br.com.mouraoclareza.shared.exception.InvalidContextSelectionException;
import br.com.mouraoclareza.shared.exception.ResourceNotFoundException;
import br.com.mouraoclareza.shared.exception.ValidationErrorItem;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.IdempotentResult;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.ResponseEnvelope;
import br.com.mouraoclareza.shared.pagination.BoundCursorCodec;
import br.com.mouraoclareza.shared.pagination.BoundCursorCodec.CursorScope;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.RlsTransactionExecutor;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Array;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Serviço para Configurações de Contabilização Automática (CLZ-021)
 * e Relatórios Contábeis Derivados em SQL nativo sob RLS (CLZ-022 / ADR-004 §2.2).
 */
@Service
public class AccountingReportsService {

    private static final int DEFAULT_LIMIT = 25;
    private static final int MAX_LIMIT = 100;
    private static final Set<String> VALID_REGIMES = Set.of("CASH", "ACCRUAL");
    private static final BigDecimal HUNDRED = new BigDecimal("100");

    private final JdbcTemplate jdbcTemplate;
    private final RlsTransactionExecutor rlsExecutor;
    private final IdempotencyExecutor idempotencyExecutor;
    private final AuditTrailService auditTrailService;
    private final Clock clock;

    public AccountingReportsService(
            JdbcTemplate jdbcTemplate,
            RlsTransactionExecutor rlsExecutor,
            IdempotencyExecutor idempotencyExecutor,
            AuditTrailService auditTrailService,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.rlsExecutor = rlsExecutor;
        this.idempotencyExecutor = idempotencyExecutor;
        this.auditTrailService = auditTrailService;
        this.clock = clock;
    }

    public AccountingPostingSettingsView getPostingSettings() {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        return rlsExecutor.executeInTenantTransaction(ctx, () -> loadPostingSettingsOrDefault(ctx));
    }

    public IdempotentResult<AccountingPostingSettingsView> upsertPostingSettings(
            String idempotencyKey,
            UpsertAccountingPostingSettingsRequest request
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.write");
        TenantContextHolder.requireCompanyScope();

        if (request == null || request.autoPostingEnabled() == null) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("autoPostingEnabled", "REQUIRED_AUTO_POSTING_ENABLED", "Informe autoPostingEnabled.")
            ));
        }
        String regime = request.regime() != null ? request.regime().trim().toUpperCase(Locale.ROOT) : "";
        if (!VALID_REGIMES.contains(regime)) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("regime", "INVALID_POSTING_REGIME", "Regime inválido. Use CASH ou ACCRUAL.")
            ));
        }
        boolean enabled = request.autoPostingEnabled();
        if (enabled && "ACCRUAL".equals(regime)
                && (request.payablesControlAccountId() == null || request.receivablesControlAccountId() == null)) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem(
                            "payablesControlAccountId",
                            "ACCRUAL_CONTROL_ACCOUNTS_REQUIRED",
                            "Contas de controle de pagar e receber são obrigatórias no regime ACCRUAL."
                    )
            ));
        }

        return rlsExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "accounting.posting_settings.upsert",
                        idempotencyKey,
                        request,
                        AccountingPostingSettingsView.class,
                        () -> {
                            validateOptionalPostingAccount(ctx, request.payablesControlAccountId(), "payablesControlAccountId");
                            validateOptionalPostingAccount(ctx, request.receivablesControlAccountId(), "receivablesControlAccountId");
                            validateOptionalPostingAccount(ctx, request.interestExpenseAccountId(), "interestExpenseAccountId");
                            validateOptionalPostingAccount(ctx, request.interestRevenueAccountId(), "interestRevenueAccountId");
                            validateOptionalPostingAccount(ctx, request.discountReceivedAccountId(), "discountReceivedAccountId");
                            validateOptionalPostingAccount(ctx, request.discountGrantedAccountId(), "discountGrantedAccountId");

                            AccountingPostingSettingsView before = loadPostingSettingsOrDefault(ctx);
                            Instant now = Instant.now(clock);
                            UUID candidateId = UUID.randomUUID();
                            UUID settingsId = jdbcTemplate.queryForObject(
                                    """
                                    INSERT INTO accounting_posting_settings (
                                        id, tenant_id, company_id, auto_posting_enabled, regime,
                                        payables_control_account_id, receivables_control_account_id,
                                        interest_expense_account_id, interest_revenue_account_id,
                                        discount_received_account_id, discount_granted_account_id,
                                        created_by_id, updated_at
                                    ) VALUES (
                                        ?, ?, ?, ?, ?::accounting_posting_regime,
                                        ?, ?, ?, ?, ?, ?, ?, ?
                                    )
                                    ON CONFLICT (tenant_id, company_id) DO UPDATE SET
                                        auto_posting_enabled = EXCLUDED.auto_posting_enabled,
                                        regime = EXCLUDED.regime,
                                        payables_control_account_id = EXCLUDED.payables_control_account_id,
                                        receivables_control_account_id = EXCLUDED.receivables_control_account_id,
                                        interest_expense_account_id = EXCLUDED.interest_expense_account_id,
                                        interest_revenue_account_id = EXCLUDED.interest_revenue_account_id,
                                        discount_received_account_id = EXCLUDED.discount_received_account_id,
                                        discount_granted_account_id = EXCLUDED.discount_granted_account_id,
                                        updated_by_id = EXCLUDED.created_by_id,
                                        updated_at = EXCLUDED.updated_at
                                    RETURNING id
                                    """,
                                    UUID.class,
                                    candidateId,
                                    ctx.tenantId(),
                                    ctx.activeCompanyId(),
                                    enabled,
                                    regime,
                                    request.payablesControlAccountId(),
                                    request.receivablesControlAccountId(),
                                    request.interestExpenseAccountId(),
                                    request.interestRevenueAccountId(),
                                    request.discountReceivedAccountId(),
                                    request.discountGrantedAccountId(),
                                    ctx.userId(),
                                    Timestamp.from(now)
                            );

                            AccountingPostingSettingsView after = loadPostingSettingsOrDefault(ctx);
                            auditTrailService.recordAuditLog(
                                    "accounting.posting_settings.upserted",
                                    "AccountingPostingSettings",
                                    settingsId,
                                    null,
                                    before.updatedAt() != null ? before : null,
                                    after
                            );
                            return new ResponseEnvelope<>(200, "AccountingPostingSettings", settingsId, after);
                        }
                )
        );
    }

    public TrialBalanceReportView getTrialBalance(
            LocalDate fromDate,
            LocalDate toDate,
            UUID queryBranchId,
            boolean includeZeroBalance
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        validateDateRange(fromDate, toDate);
        UUID effectiveBranchId = resolveEffectiveBranchId(ctx, queryBranchId);

        return rlsExecutor.executeInTenantTransaction(ctx, () -> {
            boolean hasPostings = Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                    """
                    SELECT EXISTS (
                        SELECT 1
                          FROM journal_entries je
                         WHERE je.tenant_id = ?
                           AND je.company_id = ?
                           AND je.status IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status)
                           AND je.entry_date <= ?
                           AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                    )
                    """,
                    Boolean.class,
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    Date.valueOf(toDate),
                    effectiveBranchId,
                    effectiveBranchId
            ));

            record AggRow(
                    UUID accountId, String code, String name, String accountType,
                    String normalSide, boolean isPosting, UUID parentId,
                    BigDecimal openingDebit, BigDecimal openingCredit,
                    BigDecimal periodDebit, BigDecimal periodCredit
            ) {}

            List<AggRow> aggRows = jdbcTemplate.query(
                    """
                    SELECT
                        a.id AS account_id,
                        a.code,
                        a.name,
                        a.account_type::text AS account_type,
                        a.normal_side::text AS normal_side,
                        a.is_posting,
                        a.parent_id,
                        COALESCE(SUM(CASE WHEN je.id IS NOT NULL AND je.entry_date < ? THEN l.debit ELSE 0 END), 0.0000) AS opening_debit,
                        COALESCE(SUM(CASE WHEN je.id IS NOT NULL AND je.entry_date < ? THEN l.credit ELSE 0 END), 0.0000) AS opening_credit,
                        COALESCE(SUM(CASE WHEN je.id IS NOT NULL AND je.entry_date >= ? AND je.entry_date <= ? THEN l.debit ELSE 0 END), 0.0000) AS period_debit,
                        COALESCE(SUM(CASE WHEN je.id IS NOT NULL AND je.entry_date >= ? AND je.entry_date <= ? THEN l.credit ELSE 0 END), 0.0000) AS period_credit
                      FROM accounts a
                      LEFT JOIN journal_entry_lines l
                        ON l.tenant_id = a.tenant_id
                       AND l.company_id = a.company_id
                       AND l.account_id = a.id
                      LEFT JOIN journal_entries je
                        ON je.tenant_id = l.tenant_id
                       AND je.company_id = l.company_id
                       AND je.id = l.journal_entry_id
                       AND je.status IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status)
                       AND je.entry_date <= ?
                       AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                     WHERE a.tenant_id = ?
                       AND a.company_id = ?
                       AND a.deleted_at IS NULL
                       AND a.is_posting = true
                     GROUP BY a.id, a.code, a.name, a.account_type, a.normal_side, a.is_posting, a.parent_id
                     ORDER BY a.code ASC, a.id ASC
                    """,
                    (rs, rowNum) -> new AggRow(
                            rs.getObject("account_id", UUID.class),
                            rs.getString("code"),
                            rs.getString("name"),
                            rs.getString("account_type"),
                            rs.getString("normal_side"),
                            rs.getBoolean("is_posting"),
                            rs.getObject("parent_id", UUID.class),
                            rs.getBigDecimal("opening_debit"),
                            rs.getBigDecimal("opening_credit"),
                            rs.getBigDecimal("period_debit"),
                            rs.getBigDecimal("period_credit")
                    ),
                    Date.valueOf(fromDate),
                    Date.valueOf(fromDate),
                    Date.valueOf(fromDate),
                    Date.valueOf(toDate),
                    Date.valueOf(fromDate),
                    Date.valueOf(toDate),
                    Date.valueOf(toDate),
                    effectiveBranchId,
                    effectiveBranchId,
                    ctx.tenantId(),
                    ctx.activeCompanyId()
            );

            List<TrialBalanceRowView> rows = new ArrayList<>();
            Money totalOpeningDebit = Money.ZERO;
            Money totalOpeningCredit = Money.ZERO;
            Money totalPeriodDebit = Money.ZERO;
            Money totalPeriodCredit = Money.ZERO;
            Money totalClosingDebit = Money.ZERO;
            Money totalClosingCredit = Money.ZERO;

            for (AggRow r : aggRows) {
                BigDecimal openNet = r.openingDebit().subtract(r.openingCredit());
                BigDecimal closeNet = openNet.add(r.periodDebit()).subtract(r.periodCredit());
                Money openAbs = Money.ofBigDecimal(openNet.abs());
                String openSide = sideOf(openNet);
                Money pDebit = Money.ofBigDecimal(r.periodDebit());
                Money pCredit = Money.ofBigDecimal(r.periodCredit());
                Money closeAbs = Money.ofBigDecimal(closeNet.abs());
                String closeSide = sideOf(closeNet);

                if ("DEBIT".equals(openSide)) {
                    totalOpeningDebit = totalOpeningDebit.add(openAbs);
                } else if ("CREDIT".equals(openSide)) {
                    totalOpeningCredit = totalOpeningCredit.add(openAbs);
                }
                totalPeriodDebit = totalPeriodDebit.add(pDebit);
                totalPeriodCredit = totalPeriodCredit.add(pCredit);
                if ("DEBIT".equals(closeSide)) {
                    totalClosingDebit = totalClosingDebit.add(closeAbs);
                } else if ("CREDIT".equals(closeSide)) {
                    totalClosingCredit = totalClosingCredit.add(closeAbs);
                }

                boolean allZero = openAbs.isZero() && pDebit.isZero() && pCredit.isZero() && closeAbs.isZero();
                if (!includeZeroBalance && allZero) {
                    continue;
                }

                rows.add(new TrialBalanceRowView(
                        r.accountId(),
                        r.code(),
                        r.name(),
                        r.accountType(),
                        r.normalSide(),
                        r.isPosting(),
                        r.parentId(),
                        openAbs,
                        openSide,
                        pDebit,
                        pCredit,
                        closeAbs,
                        closeSide
                ));
            }

            boolean isBalanced = totalOpeningDebit.compareTo(totalOpeningCredit) == 0
                    && totalPeriodDebit.compareTo(totalPeriodCredit) == 0
                    && totalClosingDebit.compareTo(totalClosingCredit) == 0;

            return new TrialBalanceReportView(
                    ctx.activeCompanyId(),
                    effectiveBranchId,
                    fromDate,
                    toDate,
                    Instant.now(clock),
                    hasPostings ? "ACCOUNTING_POSTED" : "EMPTY_NO_POSTINGS",
                    isBalanced,
                    totalOpeningDebit,
                    totalOpeningCredit,
                    totalPeriodDebit,
                    totalPeriodCredit,
                    totalClosingDebit,
                    totalClosingCredit,
                    rows
            );
        });
    }

    public GeneralLedgerReportView getGeneralLedger(
            UUID accountId,
            LocalDate fromDate,
            LocalDate toDate,
            UUID queryBranchId,
            String cursor,
            int rawLimit
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        validateDateRange(fromDate, toDate);
        UUID effectiveBranchId = resolveEffectiveBranchId(ctx, queryBranchId);
        int limit = clampLimit(rawLimit);

        Map<String, Object> filters = new LinkedHashMap<>();
        filters.put("accountId", accountId.toString());
        filters.put("fromDate", fromDate.toString());
        filters.put("toDate", toDate.toString());

        CursorScope scope = new CursorScope(
                "general_ledger",
                ctx.tenantId(),
                ctx.activeCompanyId(),
                effectiveBranchId,
                "entry_date_asc,entry_number_asc,line_number_asc,line_id_asc",
                filters
        );
        Map<String, Object> cursorPos = BoundCursorCodec.decodeCursor(cursor, scope);
        Date cursorEntryDate = cursorPos == null ? null : Date.valueOf(String.valueOf(cursorPos.get("entryDate")));
        String cursorEntryNumber = cursorPos == null ? null : String.valueOf(cursorPos.get("entryNumber"));
        Integer cursorLineNumber = cursorPos == null ? null : Integer.valueOf(String.valueOf(cursorPos.get("lineNumber")));
        UUID cursorLineId = cursorPos == null ? null : UUID.fromString(String.valueOf(cursorPos.get("lineId")));

        return rlsExecutor.executeInTenantTransaction(ctx, () -> {
            List<AccountingAccountView> accountRows = jdbcTemplate.query(
                    """
                    SELECT
                        id, tenant_id, company_id, parent_id, code, name,
                        account_type::text AS account_type,
                        normal_side::text AS normal_side,
                        dre_group::text AS dre_group,
                        is_posting, is_active, created_at
                      FROM accounts
                     WHERE id = ? AND tenant_id = ? AND company_id = ? AND deleted_at IS NULL
                    """,
                    (rs, rowNum) -> new AccountingAccountView(
                            rs.getObject("id", UUID.class),
                            rs.getObject("tenant_id", UUID.class),
                            rs.getObject("company_id", UUID.class),
                            rs.getObject("parent_id", UUID.class),
                            rs.getString("code"),
                            rs.getString("name"),
                            rs.getString("account_type"),
                            rs.getString("normal_side"),
                            rs.getString("dre_group"),
                            rs.getBoolean("is_posting"),
                            rs.getBoolean("is_active"),
                            rs.getTimestamp("created_at").toInstant()
                    ),
                    accountId,
                    ctx.tenantId(),
                    ctx.activeCompanyId()
            );
            if (accountRows.isEmpty()) {
                throw new ResourceNotFoundException("ACCOUNT_NOT_FOUND", "Conta contábil não encontrada na empresa ativa.");
            }
            AccountingAccountView account = accountRows.getFirst();
            if (!account.isPosting()) {
                throw new DomainValidationException(List.of(
                        new ValidationErrorItem(
                                "accountId",
                                "SYNTHETIC_ACCOUNT_NOT_ALLOWED",
                                "O Razão Analítico aceita apenas contas analíticas (isPosting = true)."
                        )
                ));
            }

            boolean hasPostings = Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                    """
                    SELECT EXISTS (
                        SELECT 1
                          FROM journal_entry_lines l
                          JOIN journal_entries je
                            ON je.tenant_id = l.tenant_id
                           AND je.company_id = l.company_id
                           AND je.id = l.journal_entry_id
                         WHERE l.tenant_id = ?
                           AND l.company_id = ?
                           AND l.account_id = ?
                           AND je.status IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status)
                           AND je.entry_date <= ?
                           AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                    )
                    """,
                    Boolean.class,
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    accountId,
                    Date.valueOf(toDate),
                    effectiveBranchId,
                    effectiveBranchId
            ));

            BigDecimal openingNet = jdbcTemplate.queryForObject(
                    """
                    SELECT COALESCE(SUM(l.debit - l.credit), 0.0000)
                      FROM journal_entry_lines l
                      JOIN journal_entries je
                        ON je.tenant_id = l.tenant_id
                       AND je.company_id = l.company_id
                       AND je.id = l.journal_entry_id
                     WHERE l.tenant_id = ?
                       AND l.company_id = ?
                       AND l.account_id = ?
                       AND je.status IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status)
                       AND je.entry_date < ?
                       AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                    """,
                    BigDecimal.class,
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    accountId,
                    Date.valueOf(fromDate),
                    effectiveBranchId,
                    effectiveBranchId
            );
            if (openingNet == null) {
                openingNet = BigDecimal.ZERO;
            }

            record PeriodTotals(BigDecimal totalDebit, BigDecimal totalCredit) {}
            PeriodTotals periodTotals = jdbcTemplate.queryForObject(
                    """
                    SELECT
                        COALESCE(SUM(l.debit), 0.0000) AS total_debit,
                        COALESCE(SUM(l.credit), 0.0000) AS total_credit
                      FROM journal_entry_lines l
                      JOIN journal_entries je
                        ON je.tenant_id = l.tenant_id
                       AND je.company_id = l.company_id
                       AND je.id = l.journal_entry_id
                     WHERE l.tenant_id = ?
                       AND l.company_id = ?
                       AND l.account_id = ?
                       AND je.status IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status)
                       AND je.entry_date >= ?
                       AND je.entry_date <= ?
                       AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                    """,
                    (rs, rowNum) -> new PeriodTotals(rs.getBigDecimal("total_debit"), rs.getBigDecimal("total_credit")),
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    accountId,
                    Date.valueOf(fromDate),
                    Date.valueOf(toDate),
                    effectiveBranchId,
                    effectiveBranchId
            );
            BigDecimal totalDebitBd = periodTotals != null ? periodTotals.totalDebit() : BigDecimal.ZERO;
            BigDecimal totalCreditBd = periodTotals != null ? periodTotals.totalCredit() : BigDecimal.ZERO;
            BigDecimal closingNet = openingNet.add(totalDebitBd).subtract(totalCreditBd);

            BigDecimal priorPageNet = BigDecimal.ZERO;
            if (cursorEntryDate != null) {
                BigDecimal fetchedPrior = jdbcTemplate.queryForObject(
                        """
                        SELECT COALESCE(SUM(l.debit - l.credit), 0.0000)
                          FROM journal_entry_lines l
                          JOIN journal_entries je
                            ON je.tenant_id = l.tenant_id
                           AND je.company_id = l.company_id
                           AND je.id = l.journal_entry_id
                         WHERE l.tenant_id = ?
                           AND l.company_id = ?
                           AND l.account_id = ?
                           AND je.status IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status)
                           AND je.entry_date >= ?
                           AND je.entry_date <= ?
                           AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                           AND (je.entry_date, je.entry_number, l.line_number, l.id) <= (?, ?, ?, ?)
                        """,
                        BigDecimal.class,
                        ctx.tenantId(),
                        ctx.activeCompanyId(),
                        accountId,
                        Date.valueOf(fromDate),
                        Date.valueOf(toDate),
                        effectiveBranchId,
                        effectiveBranchId,
                        cursorEntryDate,
                        cursorEntryNumber,
                        cursorLineNumber,
                        cursorLineId
                );
                if (fetchedPrior != null) {
                    priorPageNet = fetchedPrior;
                }
            }

            record RawMovement(
                    UUID lineId, UUID journalEntryId, String entryNumber, LocalDate entryDate,
                    String entryStatus, String sourceType, UUID sourceId, UUID reversesEntryId,
                    int lineNumber, String description, String costCenterCode,
                    BigDecimal debit, BigDecimal credit
            ) {}

            List<RawMovement> rawRows = jdbcTemplate.query(
                    """
                    SELECT
                        l.id AS line_id,
                        je.id AS journal_entry_id,
                        je.entry_number,
                        je.entry_date,
                        je.status::text AS entry_status,
                        je.source_type,
                        je.source_id,
                        je.reverses_entry_id,
                        l.line_number,
                        COALESCE(NULLIF(btrim(l.description), ''), je.description) AS resolved_description,
                        l.cost_center_code,
                        l.debit,
                        l.credit
                      FROM journal_entry_lines l
                      JOIN journal_entries je
                        ON je.tenant_id = l.tenant_id
                       AND je.company_id = l.company_id
                       AND je.id = l.journal_entry_id
                     WHERE l.tenant_id = ?
                       AND l.company_id = ?
                       AND l.account_id = ?
                       AND je.status IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status)
                       AND je.entry_date >= ?
                       AND je.entry_date <= ?
                       AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                       AND (?::date IS NULL OR (je.entry_date, je.entry_number, l.line_number, l.id) > (?::date, ?::text, ?::int, ?::uuid))
                     ORDER BY je.entry_date ASC, je.entry_number ASC, l.line_number ASC, l.id ASC
                     LIMIT ?
                    """,
                    (rs, rowNum) -> new RawMovement(
                            rs.getObject("line_id", UUID.class),
                            rs.getObject("journal_entry_id", UUID.class),
                            rs.getString("entry_number"),
                            rs.getDate("entry_date").toLocalDate(),
                            rs.getString("entry_status"),
                            rs.getString("source_type"),
                            rs.getObject("source_id", UUID.class),
                            rs.getObject("reverses_entry_id", UUID.class),
                            rs.getInt("line_number"),
                            rs.getString("resolved_description"),
                            rs.getString("cost_center_code"),
                            rs.getBigDecimal("debit"),
                            rs.getBigDecimal("credit")
                    ),
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    accountId,
                    Date.valueOf(fromDate),
                    Date.valueOf(toDate),
                    effectiveBranchId,
                    effectiveBranchId,
                    cursorEntryDate,
                    cursorEntryDate,
                    cursorEntryNumber,
                    cursorLineNumber,
                    cursorLineId,
                    limit + 1
            );

            boolean hasNext = rawRows.size() > limit;
            List<RawMovement> pageRaw = hasNext ? rawRows.subList(0, limit) : rawRows;

            BigDecimal runningNet = openingNet.add(priorPageNet);
            List<GeneralLedgerMovementView> items = new ArrayList<>(pageRaw.size());
            for (RawMovement m : pageRaw) {
                runningNet = runningNet.add(m.debit()).subtract(m.credit());
                items.add(new GeneralLedgerMovementView(
                        m.lineId(),
                        m.journalEntryId(),
                        m.entryNumber(),
                        m.entryDate(),
                        m.entryStatus(),
                        m.sourceType(),
                        m.sourceId(),
                        m.reversesEntryId(),
                        m.lineNumber(),
                        m.description(),
                        m.costCenterCode(),
                        Money.ofBigDecimal(m.debit()),
                        Money.ofBigDecimal(m.credit()),
                        Money.ofBigDecimal(runningNet.abs()),
                        sideOf(runningNet)
                ));
            }

            String nextCursor = null;
            if (hasNext && !pageRaw.isEmpty()) {
                RawMovement last = pageRaw.getLast();
                nextCursor = BoundCursorCodec.encodeCursor(scope, Map.of(
                        "entryDate", last.entryDate().toString(),
                        "entryNumber", last.entryNumber(),
                        "lineNumber", Integer.toString(last.lineNumber()),
                        "lineId", last.lineId().toString()
                ));
            }

            return new GeneralLedgerReportView(
                    ctx.activeCompanyId(),
                    effectiveBranchId,
                    account,
                    fromDate,
                    toDate,
                    Instant.now(clock),
                    hasPostings ? "ACCOUNTING_POSTED" : "EMPTY_NO_POSTINGS",
                    Money.ofBigDecimal(openingNet.abs()),
                    sideOf(openingNet),
                    Money.ofBigDecimal(totalDebitBd),
                    Money.ofBigDecimal(totalCreditBd),
                    Money.ofBigDecimal(closingNet.abs()),
                    sideOf(closingNet),
                    items,
                    new PageInfo(limit, hasNext, nextCursor)
            );
        });
    }

    public DreReportView getDre(
            LocalDate fromDate,
            LocalDate toDate,
            UUID queryBranchId,
            boolean includeEntryIds
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        validateDateRange(fromDate, toDate);
        UUID effectiveBranchId = resolveEffectiveBranchId(ctx, queryBranchId);

        return rlsExecutor.executeInTenantTransaction(ctx, () -> {
            record DreAgg(
                    UUID accountId, String code, String name, String dreGroup,
                    BigDecimal totalDebit, BigDecimal totalCredit, List<UUID> entryIds
            ) {}

            List<DreAgg> rows = jdbcTemplate.query(
                    """
                    SELECT
                        a.id AS account_id,
                        a.code,
                        a.name,
                        a.dre_group::text AS dre_group,
                        COALESCE(SUM(l.debit), 0.0000) AS total_debit,
                        COALESCE(SUM(l.credit), 0.0000) AS total_credit,
                        ARRAY_AGG(DISTINCT je.id) AS entry_ids
                      FROM accounts a
                      JOIN journal_entry_lines l
                        ON l.tenant_id = a.tenant_id
                       AND l.company_id = a.company_id
                       AND l.account_id = a.id
                      JOIN journal_entries je
                        ON je.tenant_id = l.tenant_id
                       AND je.company_id = l.company_id
                       AND je.id = l.journal_entry_id
                     WHERE a.tenant_id = ?
                       AND a.company_id = ?
                       AND a.deleted_at IS NULL
                       AND a.dre_group IS NOT NULL
                       AND je.status IN ('POSTED'::journal_entry_status, 'REVERSED'::journal_entry_status)
                       AND je.entry_date >= ?
                       AND je.entry_date <= ?
                       AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                     GROUP BY a.id, a.code, a.name, a.dre_group
                     ORDER BY a.code ASC, a.id ASC
                    """,
                    (rs, rowNum) -> {
                        List<UUID> ids = List.of();
                        if (includeEntryIds) {
                            Array arr = rs.getArray("entry_ids");
                            if (arr != null) {
                                Object[] rawArr = (Object[]) arr.getArray();
                                List<UUID> parsed = new ArrayList<>(rawArr.length);
                                for (Object o : rawArr) {
                                    if (o instanceof UUID u) {
                                        parsed.add(u);
                                    } else if (o != null) {
                                        parsed.add(UUID.fromString(o.toString()));
                                    }
                                }
                                ids = List.copyOf(parsed);
                            }
                        }
                        return new DreAgg(
                                rs.getObject("account_id", UUID.class),
                                rs.getString("code"),
                                rs.getString("name"),
                                rs.getString("dre_group"),
                                rs.getBigDecimal("total_debit"),
                                rs.getBigDecimal("total_credit"),
                                ids
                        );
                    },
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    Date.valueOf(fromDate),
                    Date.valueOf(toDate),
                    effectiveBranchId,
                    effectiveBranchId
            );

            String dataSource = rows.isEmpty() ? "EMPTY_NO_POSTINGS" : "ACCOUNTING_POSTED";

            Map<String, List<DreAccountBreakdownView>> byGroup = new LinkedHashMap<>();
            Map<String, Money> groupTotals = new LinkedHashMap<>();
            Map<String, Set<UUID>> groupEntryIds = new LinkedHashMap<>();
            for (String g : List.of(
                    "GROSS_REVENUE", "REVENUE_DEDUCTIONS", "COGS",
                    "OPERATING_EXPENSES", "FINANCIAL_REVENUE", "FINANCIAL_EXPENSE", "INCOME_TAX"
            )) {
                byGroup.put(g, new ArrayList<>());
                groupTotals.put(g, Money.ZERO);
                groupEntryIds.put(g, new LinkedHashSet<>());
            }

            for (DreAgg r : rows) {
                boolean creditNature = "GROSS_REVENUE".equals(r.dreGroup()) || "FINANCIAL_REVENUE".equals(r.dreGroup());
                BigDecimal amountBd = creditNature
                        ? r.totalCredit().subtract(r.totalDebit())
                        : r.totalDebit().subtract(r.totalCredit());
                Money amount = Money.ofBigDecimal(amountBd);

                byGroup.get(r.dreGroup()).add(new DreAccountBreakdownView(
                        r.accountId(),
                        r.code(),
                        r.name(),
                        amount,
                        r.entryIds()
                ));
                groupTotals.put(r.dreGroup(), groupTotals.get(r.dreGroup()).add(amount));
                if (includeEntryIds) {
                    groupEntryIds.get(r.dreGroup()).addAll(r.entryIds());
                }
            }

            Money grossRevenue = groupTotals.get("GROSS_REVENUE");
            Money revenueDeductions = groupTotals.get("REVENUE_DEDUCTIONS");
            Money netRevenue = grossRevenue.subtract(revenueDeductions);
            Money cogs = groupTotals.get("COGS");
            Money grossProfit = netRevenue.subtract(cogs);
            Money operatingExpenses = groupTotals.get("OPERATING_EXPENSES");
            Money operatingIncome = grossProfit.subtract(operatingExpenses);
            Money financialRevenue = groupTotals.get("FINANCIAL_REVENUE");
            Money financialExpense = groupTotals.get("FINANCIAL_EXPENSE");
            Money financialResult = financialRevenue.subtract(financialExpense);
            Money ebt = operatingIncome.add(financialResult);
            Money incomeTax = groupTotals.get("INCOME_TAX");
            Money netIncome = ebt.subtract(incomeTax);

            String netMarginPercent = null;
            if (netRevenue.isPositive()) {
                BigDecimal margin = netIncome.toBigDecimal()
                        .multiply(HUNDRED)
                        .divide(netRevenue.toBigDecimal(), 4, RoundingMode.HALF_UP);
                netMarginPercent = margin.toPlainString();
            }

            List<DreSectionView> sections = List.of(
                    groupSection("GROSS_REVENUE", "Receita Bruta", "+", grossRevenue, byGroup, groupEntryIds),
                    groupSection("REVENUE_DEDUCTIONS", "Deduções sobre Vendas", "-", revenueDeductions, byGroup, groupEntryIds),
                    subtotalSection("NET_REVENUE", "Receita Líquida", "SUBTOTAL", netRevenue),
                    groupSection("COGS", "Custo das Mercadorias / Serviços (CMV/CPV/CSP)", "-", cogs, byGroup, groupEntryIds),
                    subtotalSection("GROSS_PROFIT", "Lucro Bruto", "SUBTOTAL", grossProfit),
                    groupSection("OPERATING_EXPENSES", "Despesas Operacionais", "-", operatingExpenses, byGroup, groupEntryIds),
                    subtotalSection("OPERATING_INCOME", "Resultado Operacional (EBIT)", "SUBTOTAL", operatingIncome),
                    groupSection("FINANCIAL_REVENUE", "Receitas Financeiras", "+", financialRevenue, byGroup, groupEntryIds),
                    groupSection("FINANCIAL_EXPENSE", "Despesas Financeiras", "-", financialExpense, byGroup, groupEntryIds),
                    subtotalSection("FINANCIAL_RESULT", "Resultado Financeiro Líquido", "SUBTOTAL", financialResult),
                    subtotalSection("EBT", "LAIR — Resultado Antes dos Tributos", "SUBTOTAL", ebt),
                    groupSection("INCOME_TAX", "IRPJ / CSLL", "-", incomeTax, byGroup, groupEntryIds),
                    subtotalSection("NET_INCOME", "Lucro / Prejuízo Líquido", "TOTAL", netIncome)
            );

            return new DreReportView(
                    ctx.activeCompanyId(),
                    effectiveBranchId,
                    fromDate,
                    toDate,
                    Instant.now(clock),
                    dataSource,
                    grossRevenue,
                    revenueDeductions,
                    netRevenue,
                    cogs,
                    grossProfit,
                    operatingExpenses,
                    operatingIncome,
                    financialRevenue,
                    financialExpense,
                    financialResult,
                    ebt,
                    incomeTax,
                    netIncome,
                    netMarginPercent,
                    sections
            );
        });
    }

    private AccountingPostingSettingsView loadPostingSettingsOrDefault(AuthenticatedTenantContext ctx) {
        List<AccountingPostingSettingsView> rows = jdbcTemplate.query(
                """
                SELECT company_id, auto_posting_enabled, regime::text AS regime,
                       payables_control_account_id, receivables_control_account_id,
                       interest_expense_account_id, interest_revenue_account_id,
                       discount_received_account_id, discount_granted_account_id,
                       updated_at
                  FROM accounting_posting_settings
                 WHERE tenant_id = ? AND company_id = ?
                """,
                (rs, rowNum) -> new AccountingPostingSettingsView(
                        rs.getObject("company_id", UUID.class),
                        rs.getBoolean("auto_posting_enabled"),
                        rs.getString("regime"),
                        rs.getObject("payables_control_account_id", UUID.class),
                        rs.getObject("receivables_control_account_id", UUID.class),
                        rs.getObject("interest_expense_account_id", UUID.class),
                        rs.getObject("interest_revenue_account_id", UUID.class),
                        rs.getObject("discount_received_account_id", UUID.class),
                        rs.getObject("discount_granted_account_id", UUID.class),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                ctx.tenantId(),
                ctx.activeCompanyId()
        );
        if (rows.isEmpty()) {
            return new AccountingPostingSettingsView(
                    ctx.activeCompanyId(),
                    false,
                    "CASH",
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null
            );
        }
        return rows.getFirst();
    }

    private void validateOptionalPostingAccount(AuthenticatedTenantContext ctx, UUID accountId, String field) {
        if (accountId == null) {
            return;
        }
        record AccInfo(boolean isPosting, boolean isActive, Instant deletedAt) {}
        List<AccInfo> rows = jdbcTemplate.query(
                "SELECT is_posting, is_active, deleted_at FROM accounts WHERE id = ? AND tenant_id = ? AND company_id = ?",
                (rs, rowNum) -> new AccInfo(
                        rs.getBoolean("is_posting"),
                        rs.getBoolean("is_active"),
                        rs.getTimestamp("deleted_at") != null ? rs.getTimestamp("deleted_at").toInstant() : null
                ),
                accountId,
                ctx.tenantId(),
                ctx.activeCompanyId()
        );
        if (rows.isEmpty() || rows.getFirst().deletedAt() != null) {
            throw new ResourceNotFoundException("ACCOUNT_NOT_FOUND", "Conta contábil informada em " + field + " não encontrada.");
        }
        if (!rows.getFirst().isActive()) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem(field, "INACTIVE_ACCOUNT", "Conta contábil em " + field + " deve estar ativa.")
            ));
        }
        if (!rows.getFirst().isPosting()) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem(field, "NON_POSTING_ACCOUNT", "Conta contábil em " + field + " deve ser analítica (isPosting = true).")
            ));
        }
    }

    private static void validateDateRange(LocalDate fromDate, LocalDate toDate) {
        if (fromDate == null || toDate == null) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("fromDate", "REQUIRED_DATE_RANGE", "fromDate e toDate são obrigatórios.")
            ));
        }
        if (toDate.isBefore(fromDate)) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("toDate", "INVALID_DATE_RANGE", "toDate deve ser maior ou igual a fromDate.")
            ));
        }
    }

    private static UUID resolveEffectiveBranchId(AuthenticatedTenantContext ctx, UUID queryBranchId) {
        UUID headerBranchId = ctx.activeBranchId();
        if (headerBranchId != null && queryBranchId != null && !headerBranchId.equals(queryBranchId)) {
            throw new InvalidContextSelectionException(
                    "Filial informada em ?branchId diverge do cabeçalho X-Clareza-Branch-Id."
            );
        }
        UUID effectiveBranchId = queryBranchId != null ? queryBranchId : headerBranchId;
        if (effectiveBranchId != null) {
            TenantContextHolder.assertCompanyAndBranchAccess(ctx.activeCompanyId(), effectiveBranchId);
        }
        return effectiveBranchId;
    }

    private static String sideOf(BigDecimal netDebitMinusCredit) {
        int cmp = netDebitMinusCredit.compareTo(BigDecimal.ZERO);
        if (cmp > 0) {
            return "DEBIT";
        }
        if (cmp < 0) {
            return "CREDIT";
        }
        return "ZERO";
    }

    private static DreSectionView groupSection(
            String code,
            String label,
            String sign,
            Money amount,
            Map<String, List<DreAccountBreakdownView>> byGroup,
            Map<String, Set<UUID>> groupEntryIds
    ) {
        return new DreSectionView(
                code,
                label,
                "GROUP",
                sign,
                amount,
                List.copyOf(byGroup.get(code)),
                List.copyOf(groupEntryIds.get(code))
        );
    }

    private static DreSectionView subtotalSection(String code, String label, String kind, Money amount) {
        return new DreSectionView(code, label, kind, "=", amount, List.of(), List.of());
    }

    private static int clampLimit(int rawLimit) {
        if (rawLimit <= 0) {
            return DEFAULT_LIMIT;
        }
        return Math.min(rawLimit, MAX_LIMIT);
    }
}
