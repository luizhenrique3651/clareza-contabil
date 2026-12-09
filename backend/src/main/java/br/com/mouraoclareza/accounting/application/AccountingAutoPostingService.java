package br.com.mouraoclareza.accounting.application;

import br.com.mouraoclareza.shared.audit.AuditTrailService;
import br.com.mouraoclareza.shared.domain.Money;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import br.com.mouraoclareza.shared.exception.ResourceConflictException;
import br.com.mouraoclareza.shared.exception.ValidationErrorItem;
import br.com.mouraoclareza.shared.observability.ClarezaMetrics;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Motor de Contabilização Automática (CLZ-021 / ADR-004 §4):
 * - Provisionamento ACCRUAL e baixa CASH/ACCRUAL na mesma transação RLS;
 * - Suporte a cash_amount = 0.0000 (desconto 100%);
 * - Propagação de cost_center_id/cost_center_code nas linhas de resultado;
 * - Estorno obrigatório via reverses_entry_id mesmo se auto_posting_enabled for desligado depois;
 * - No-op seguro quando não existe lançamento POSTED prévio.
 */
@Service
public class AccountingAutoPostingService {

    private static final ZoneId MANAUS_ZONE = ZoneId.of("America/Manaus");

    private final JdbcTemplate jdbcTemplate;
    private final AuditTrailService auditTrailService;
    private final Clock clock;
    private final ClarezaMetrics metrics;

    @Autowired
    public AccountingAutoPostingService(
            JdbcTemplate jdbcTemplate,
            AuditTrailService auditTrailService,
            Clock clock,
            ClarezaMetrics metrics
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.auditTrailService = auditTrailService;
        this.clock = clock;
        this.metrics = metrics;
    }

    public AccountingAutoPostingService(
            JdbcTemplate jdbcTemplate,
            AuditTrailService auditTrailService,
            Clock clock
    ) {
        this(jdbcTemplate, auditTrailService, clock, null);
    }

    public void onFinancialRecordCreated(
            AuthenticatedTenantContext ctx,
            UUID recordId,
            String recordType,
            UUID branchId,
            UUID categoryId,
            UUID costCenterId,
            LocalDate issueDate,
            LocalDate dueDate,
            Money amount,
            String description
    ) {
        PostingSettings settings = loadSettings(ctx.tenantId(), ctx.activeCompanyId());
        if (!settings.autoPostingEnabled() || !"ACCRUAL".equals(settings.regime())) {
            return;
        }

        LocalDate entryDate = issueDate != null ? issueDate : dueDate;
        ResolvedAcc categoryAcc = resolveCategoryAccount(ctx, categoryId);
        UUID controlAccountId = "PAYABLE".equals(recordType)
                ? settings.payablesControlAccountId()
                : settings.receivablesControlAccountId();
        ResolvedAcc controlAcc = resolveRequiredSettingsAccount(
                ctx,
                controlAccountId,
                "PAYABLE".equals(recordType) ? "payablesControlAccountId" : "receivablesControlAccountId"
        );
        ResolvedCostCenter cc = resolveCostCenter(ctx, costCenterId);

        List<AutoLine> lines = new ArrayList<>(2);
        if ("PAYABLE".equals(recordType)) {
            lines.add(new AutoLine(categoryAcc, cc, "Provisão de despesa/custo", amount, Money.ZERO));
            lines.add(new AutoLine(controlAcc, null, "Fornecedores a pagar", Money.ZERO, amount));
        } else {
            lines.add(new AutoLine(controlAcc, null, "Clientes a receber", amount, Money.ZERO));
            lines.add(new AutoLine(categoryAcc, cc, "Provisão de receita", Money.ZERO, amount));
        }

        postAutomaticEntry(
                ctx,
                branchId,
                entryDate,
                "Provisionamento " + recordType + ": " + description,
                recordType,
                recordId,
                lines
        );
    }

    public void onSettlementCreated(
            AuthenticatedTenantContext ctx,
            UUID settlementId,
            String settlementKind,
            UUID recordId,
            String recordType,
            UUID branchId,
            UUID categoryId,
            UUID costCenterId,
            UUID financialAccountId,
            Money principalAmount,
            Money interestAmount,
            Money fineAmount,
            Money discountAmount,
            Money cashAmount,
            Instant occurredAt,
            String description
    ) {
        PostingSettings settings = loadSettings(ctx.tenantId(), ctx.activeCompanyId());
        if (!settings.autoPostingEnabled()) {
            return;
        }

        LocalDate entryDate = occurredAt.atZone(MANAUS_ZONE).toLocalDate();
        boolean provisioned = Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                """
                SELECT EXISTS (
                    SELECT 1
                      FROM journal_entries
                     WHERE tenant_id = ?
                       AND company_id = ?
                       AND source_type = ?
                       AND source_id = ?
                       AND status = 'POSTED'::journal_entry_status
                )
                """,
                Boolean.class,
                ctx.tenantId(),
                ctx.activeCompanyId(),
                recordType,
                recordId
        ));

        ResolvedAcc principalAcc;
        ResolvedCostCenter principalCc = null;
        if (provisioned) {
            UUID controlAccountId = "PAYABLE".equals(recordType)
                    ? settings.payablesControlAccountId()
                    : settings.receivablesControlAccountId();
            principalAcc = resolveRequiredSettingsAccount(
                    ctx,
                    controlAccountId,
                    "PAYABLE".equals(recordType) ? "payablesControlAccountId" : "receivablesControlAccountId"
            );
        } else {
            principalAcc = resolveCategoryAccount(ctx, categoryId);
            principalCc = resolveCostCenter(ctx, costCenterId);
        }

        Money interestAndFine = interestAmount.add(fineAmount);
        List<AutoLine> lines = new ArrayList<>(4);

        if ("PAYMENT".equals(settlementKind)) {
            lines.add(new AutoLine(principalAcc, principalCc, "Baixa de principal", principalAmount, Money.ZERO));
            if (interestAndFine.isPositive()) {
                ResolvedAcc intExpAcc = resolveRequiredSettingsAccount(
                        ctx, settings.interestExpenseAccountId(), "interestExpenseAccountId"
                );
                lines.add(new AutoLine(intExpAcc, null, "Juros e multas pagos", interestAndFine, Money.ZERO));
            }
            if (discountAmount.isPositive()) {
                ResolvedAcc discRecAcc = resolveRequiredSettingsAccount(
                        ctx, settings.discountReceivedAccountId(), "discountReceivedAccountId"
                );
                lines.add(new AutoLine(discRecAcc, null, "Descontos obtidos", Money.ZERO, discountAmount));
            }
            if (cashAmount.isPositive()) {
                ResolvedAcc bankAcc = resolveFinancialAccount(ctx, financialAccountId);
                lines.add(new AutoLine(bankAcc, null, "Saída de caixa/banco", Money.ZERO, cashAmount));
            }
        } else {
            if (cashAmount.isPositive()) {
                ResolvedAcc bankAcc = resolveFinancialAccount(ctx, financialAccountId);
                lines.add(new AutoLine(bankAcc, null, "Entrada de caixa/banco", cashAmount, Money.ZERO));
            }
            if (discountAmount.isPositive()) {
                ResolvedAcc discGraAcc = resolveRequiredSettingsAccount(
                        ctx, settings.discountGrantedAccountId(), "discountGrantedAccountId"
                );
                lines.add(new AutoLine(discGraAcc, null, "Descontos concedidos", discountAmount, Money.ZERO));
            }
            lines.add(new AutoLine(principalAcc, principalCc, "Baixa de principal", Money.ZERO, principalAmount));
            if (interestAndFine.isPositive()) {
                ResolvedAcc intRevAcc = resolveRequiredSettingsAccount(
                        ctx, settings.interestRevenueAccountId(), "interestRevenueAccountId"
                );
                lines.add(new AutoLine(intRevAcc, null, "Juros e multas recebidos", Money.ZERO, interestAndFine));
            }
        }

        postAutomaticEntry(
                ctx,
                branchId,
                entryDate,
                "Baixa " + settlementKind + ": " + description,
                settlementKind,
                settlementId,
                lines
        );
    }

    public void reverseBySourceIfPosted(
            AuthenticatedTenantContext ctx,
            String sourceType,
            UUID sourceId,
            LocalDate reversalDate,
            String reason
    ) {
        record OrigEntry(UUID id, UUID branchId, String entryNumber) {}
        List<OrigEntry> rows = jdbcTemplate.query(
                """
                SELECT id, branch_id, entry_number
                  FROM journal_entries
                 WHERE tenant_id = ?
                   AND company_id = ?
                   AND source_type = ?
                   AND source_id = ?
                   AND status = 'POSTED'::journal_entry_status
                 FOR UPDATE
                """,
                (rs, rowNum) -> new OrigEntry(
                        rs.getObject("id", UUID.class),
                        rs.getObject("branch_id", UUID.class),
                        rs.getString("entry_number")
                ),
                ctx.tenantId(),
                ctx.activeCompanyId(),
                sourceType,
                sourceId
        );
        if (rows.isEmpty()) {
            return;
        }
        OrigEntry orig = rows.getFirst();

        acquirePeriodLock(ctx.tenantId(), ctx.activeCompanyId(), reversalDate);
        assertPeriodOpen(ctx.tenantId(), ctx.activeCompanyId(), reversalDate);

        record OrigLine(
                int lineNumber, UUID accountId, String accountCode, String accountName,
                UUID costCenterId, String costCenterCode, String description,
                BigDecimal debit, BigDecimal credit
        ) {}
        List<OrigLine> origLines = jdbcTemplate.query(
                """
                SELECT line_number, account_id, account_code, account_name,
                       cost_center_id, cost_center_code, description, debit, credit
                  FROM journal_entry_lines
                 WHERE tenant_id = ?
                   AND company_id = ?
                   AND journal_entry_id = ?
                 ORDER BY line_number ASC
                """,
                (rs, rowNum) -> new OrigLine(
                        rs.getInt("line_number"),
                        rs.getObject("account_id", UUID.class),
                        rs.getString("account_code"),
                        rs.getString("account_name"),
                        rs.getObject("cost_center_id", UUID.class),
                        rs.getString("cost_center_code"),
                        rs.getString("description"),
                        rs.getBigDecimal("debit"),
                        rs.getBigDecimal("credit")
                ),
                ctx.tenantId(),
                ctx.activeCompanyId(),
                orig.id()
        );

        UUID reversalId = UUID.randomUUID();
        String revNumber = generateEntryNumber("REV", reversalDate, reversalId);
        String revDesc = "Estorno automático (" + orig.entryNumber() + "): " + reason;
        if (revDesc.length() > 500) {
            revDesc = revDesc.substring(0, 500);
        }

        try {
            jdbcTemplate.update(
                    """
                    INSERT INTO journal_entries (
                        id, tenant_id, company_id, branch_id,
                        entry_number, entry_date, description,
                        source_type, source_id, status, posted_at,
                        reverses_entry_id, created_by_id
                    ) VALUES (
                        ?, ?, ?, ?,
                        ?, ?, ?,
                        'REVERSAL', ?, 'DRAFT'::journal_entry_status, NULL,
                        ?, ?
                    )
                    """,
                    reversalId,
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    orig.branchId(),
                    revNumber,
                    Date.valueOf(reversalDate),
                    revDesc,
                    orig.id(),
                    orig.id(),
                    ctx.userId()
            );

            for (OrigLine line : origLines) {
                jdbcTemplate.update(
                        """
                        INSERT INTO journal_entry_lines (
                            id, tenant_id, company_id, journal_entry_id,
                            line_number, account_id, account_code, account_name,
                            description, debit, credit, cost_center_id, cost_center_code
                        ) VALUES (
                            ?, ?, ?, ?,
                            ?, ?, ?, ?,
                            ?, ?, ?, ?, ?
                        )
                        """,
                        UUID.randomUUID(),
                        ctx.tenantId(),
                        ctx.activeCompanyId(),
                        reversalId,
                        line.lineNumber(),
                        line.accountId(),
                        line.accountCode(),
                        line.accountName(),
                        line.description(),
                        line.credit(),
                        line.debit(),
                        line.costCenterId(),
                        line.costCenterCode()
                );
            }

            Instant now = Instant.now(clock);
            jdbcTemplate.update(
                    """
                    UPDATE journal_entries
                       SET status = 'POSTED'::journal_entry_status,
                           posted_at = ?,
                           updated_by_id = ?
                     WHERE id = ? AND tenant_id = ? AND company_id = ?
                    """,
                    Timestamp.from(now),
                    ctx.userId(),
                    reversalId,
                    ctx.tenantId(),
                    ctx.activeCompanyId()
            );

            jdbcTemplate.update(
                    """
                    UPDATE journal_entries
                       SET status = 'REVERSED'::journal_entry_status,
                           updated_by_id = ?
                     WHERE id = ? AND tenant_id = ? AND company_id = ?
                    """,
                    ctx.userId(),
                    orig.id(),
                    ctx.tenantId(),
                    ctx.activeCompanyId()
            );
        } catch (DataIntegrityViolationException ex) {
            throw translatePeriodOrConflictException(ex);
        }

        if (metrics != null) {
            metrics.recordAccountingEntry("REVERSED", "auto");
        }
        auditTrailService.recordAuditLog(
                "accounting.entry.auto_reversed",
                "JournalEntry",
                reversalId,
                orig.branchId(),
                Map.of("reversedEntryId", orig.id().toString()),
                Map.of("reversalEntryId", reversalId.toString(), "sourceType", sourceType, "sourceId", sourceId.toString())
        );
    }

    public LocalDate currentManausDate() {
        return LocalDate.now(clock.withZone(MANAUS_ZONE));
    }

    private void postAutomaticEntry(
            AuthenticatedTenantContext ctx,
            UUID branchId,
            LocalDate entryDate,
            String description,
            String sourceType,
            UUID sourceId,
            List<AutoLine> lines
    ) {
        acquirePeriodLock(ctx.tenantId(), ctx.activeCompanyId(), entryDate);
        assertPeriodOpen(ctx.tenantId(), ctx.activeCompanyId(), entryDate);

        UUID entryId = UUID.randomUUID();
        String entryNumber = generateEntryNumber("AUTO", entryDate, entryId);
        String trimmedDesc = description.length() > 500 ? description.substring(0, 500) : description;

        try {
            jdbcTemplate.update(
                    """
                    INSERT INTO journal_entries (
                        id, tenant_id, company_id, branch_id,
                        entry_number, entry_date, description,
                        source_type, source_id, status, posted_at,
                        created_by_id
                    ) VALUES (
                        ?, ?, ?, ?,
                        ?, ?, ?,
                        ?, ?, 'DRAFT'::journal_entry_status, NULL,
                        ?
                    )
                    """,
                    entryId,
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    branchId,
                    entryNumber,
                    Date.valueOf(entryDate),
                    trimmedDesc,
                    sourceType,
                    sourceId,
                    ctx.userId()
            );

            int lineNumber = 1;
            for (AutoLine line : lines) {
                jdbcTemplate.update(
                        """
                        INSERT INTO journal_entry_lines (
                            id, tenant_id, company_id, journal_entry_id,
                            line_number, account_id, account_code, account_name,
                            description, debit, credit, cost_center_id, cost_center_code
                        ) VALUES (
                            ?, ?, ?, ?,
                            ?, ?, ?, ?,
                            ?, ?, ?, ?, ?
                        )
                        """,
                        UUID.randomUUID(),
                        ctx.tenantId(),
                        ctx.activeCompanyId(),
                        entryId,
                        lineNumber++,
                        line.account().id(),
                        line.account().code(),
                        line.account().name(),
                        line.description(),
                        line.debit().toBigDecimal(),
                        line.credit().toBigDecimal(),
                        line.costCenter() != null ? line.costCenter().id() : null,
                        line.costCenter() != null ? line.costCenter().code() : null
                );
            }

            Instant now = Instant.now(clock);
            jdbcTemplate.update(
                    """
                    UPDATE journal_entries
                       SET status = 'POSTED'::journal_entry_status,
                           posted_at = ?,
                           updated_by_id = ?
                     WHERE id = ? AND tenant_id = ? AND company_id = ?
                    """,
                    Timestamp.from(now),
                    ctx.userId(),
                    entryId,
                    ctx.tenantId(),
                    ctx.activeCompanyId()
            );
        } catch (DuplicateKeyException ex) {
            throw new ResourceConflictException(
                    "JOURNAL_ENTRY_SOURCE_CONFLICT",
                    "Já existe um lançamento contábil vinculado a esta origem (" + sourceType + ")."
            );
        } catch (DataIntegrityViolationException ex) {
            throw translatePeriodOrConflictException(ex);
        }

        if (metrics != null) {
            metrics.recordAccountingEntry("POSTED", "auto");
        }
        auditTrailService.recordAuditLog(
                "accounting.entry.auto_posted",
                "JournalEntry",
                entryId,
                branchId,
                null,
                Map.of("entryId", entryId.toString(), "sourceType", sourceType, "sourceId", sourceId.toString())
        );
    }

    private PostingSettings loadSettings(UUID tenantId, UUID companyId) {
        List<PostingSettings> rows = jdbcTemplate.query(
                """
                SELECT auto_posting_enabled, regime::text AS regime,
                       payables_control_account_id, receivables_control_account_id,
                       interest_expense_account_id, interest_revenue_account_id,
                       discount_received_account_id, discount_granted_account_id
                  FROM accounting_posting_settings
                 WHERE tenant_id = ? AND company_id = ?
                """,
                (rs, rowNum) -> new PostingSettings(
                        rs.getBoolean("auto_posting_enabled"),
                        rs.getString("regime"),
                        rs.getObject("payables_control_account_id", UUID.class),
                        rs.getObject("receivables_control_account_id", UUID.class),
                        rs.getObject("interest_expense_account_id", UUID.class),
                        rs.getObject("interest_revenue_account_id", UUID.class),
                        rs.getObject("discount_received_account_id", UUID.class),
                        rs.getObject("discount_granted_account_id", UUID.class)
                ),
                tenantId,
                companyId
        );
        if (rows.isEmpty()) {
            return new PostingSettings(false, "CASH", null, null, null, null, null, null);
        }
        return rows.getFirst();
    }

    private ResolvedAcc resolveCategoryAccount(AuthenticatedTenantContext ctx, UUID categoryId) {
        if (categoryId == null) {
            throw incompleteMapping("categoryId", "Categoria financeira sem vínculo contábil.");
        }
        List<UUID> accIds = jdbcTemplate.query(
                """
                SELECT accounting_account_id
                  FROM financial_categories
                 WHERE id = ? AND tenant_id = ? AND company_id = ? AND deleted_at IS NULL
                """,
                (rs, rowNum) -> rs.getObject("accounting_account_id", UUID.class),
                categoryId,
                ctx.tenantId(),
                ctx.activeCompanyId()
        );
        UUID accId = accIds.isEmpty() ? null : accIds.getFirst();
        return resolveRequiredSettingsAccount(ctx, accId, "financialCategory.accountingAccountId");
    }

    private ResolvedAcc resolveFinancialAccount(AuthenticatedTenantContext ctx, UUID financialAccountId) {
        if (financialAccountId == null) {
            throw incompleteMapping("financialAccountId", "Conta financeira sem vínculo contábil.");
        }
        List<UUID> accIds = jdbcTemplate.query(
                """
                SELECT accounting_account_id
                  FROM financial_accounts
                 WHERE id = ? AND tenant_id = ? AND company_id = ? AND deleted_at IS NULL
                """,
                (rs, rowNum) -> rs.getObject("accounting_account_id", UUID.class),
                financialAccountId,
                ctx.tenantId(),
                ctx.activeCompanyId()
        );
        UUID accId = accIds.isEmpty() ? null : accIds.getFirst();
        return resolveRequiredSettingsAccount(ctx, accId, "financialAccount.accountingAccountId");
    }

    private ResolvedAcc resolveRequiredSettingsAccount(AuthenticatedTenantContext ctx, UUID accountId, String field) {
        if (accountId == null) {
            throw incompleteMapping(field, "Mapeamento contábil obrigatório ausente: " + field);
        }
        List<ResolvedAcc> rows = jdbcTemplate.query(
                """
                SELECT id, code, name, is_posting, is_active, deleted_at
                  FROM accounts
                 WHERE id = ? AND tenant_id = ? AND company_id = ?
                """,
                (rs, rowNum) -> (rs.getTimestamp("deleted_at") != null || !rs.getBoolean("is_active") || !rs.getBoolean("is_posting"))
                        ? null
                        : new ResolvedAcc(
                                rs.getObject("id", UUID.class),
                                rs.getString("code"),
                                rs.getString("name")
                        ),
                accountId,
                ctx.tenantId(),
                ctx.activeCompanyId()
        );
        if (rows.isEmpty() || rows.getFirst() == null) {
            throw incompleteMapping(field, "Conta contábil configurada em " + field + " não está ativa ou não é analítica.");
        }
        return rows.getFirst();
    }

    private ResolvedCostCenter resolveCostCenter(AuthenticatedTenantContext ctx, UUID costCenterId) {
        if (costCenterId == null) {
            return null;
        }
        List<ResolvedCostCenter> rows = jdbcTemplate.query(
                """
                SELECT id, code
                  FROM cost_centers
                 WHERE id = ? AND tenant_id = ? AND company_id = ? AND deleted_at IS NULL AND is_active = true
                """,
                (rs, rowNum) -> new ResolvedCostCenter(rs.getObject("id", UUID.class), rs.getString("code")),
                costCenterId,
                ctx.tenantId(),
                ctx.activeCompanyId()
        );
        if (rows.isEmpty()) {
            throw incompleteMapping("costCenterId", "Centro de custo inativo ou indisponível para contabilização.");
        }
        return rows.getFirst();
    }

    private void acquirePeriodLock(UUID tenantId, UUID companyId, LocalDate date) {
        String ym = String.format("%04d-%02d", date.getYear(), date.getMonthValue());
        jdbcTemplate.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtextextended('accounting_period:' || ? || ':' || ? || ':' || ?, 0))::text",
                String.class,
                tenantId.toString(),
                companyId.toString(),
                ym
        );
    }

    private void assertPeriodOpen(UUID tenantId, UUID companyId, LocalDate date) {
        List<String> statuses = jdbcTemplate.query(
                """
                SELECT status::text AS status
                  FROM accounting_periods
                 WHERE tenant_id = ? AND company_id = ? AND year = ? AND month = ?
                """,
                (rs, rowNum) -> rs.getString("status"),
                tenantId,
                companyId,
                (short) date.getYear(),
                (short) date.getMonthValue()
        );
        if (!statuses.isEmpty() && "CLOSED".equals(statuses.getFirst())) {
            throw new ResourceConflictException(
                    "ACCOUNTING_PERIOD_CLOSED",
                    String.format("Período contábil %04d-%02d está fechado.", date.getYear(), date.getMonthValue())
            );
        }
    }

    private RuntimeException translatePeriodOrConflictException(DataIntegrityViolationException ex) {
        String msg = ex.getMessage() != null ? ex.getMessage() : "";
        if (msg.contains("is closed")) {
            return new ResourceConflictException("ACCOUNTING_PERIOD_CLOSED", "Período contábil está fechado.");
        }
        return ex;
    }

    private static DomainValidationException incompleteMapping(String field, String message) {
        return new DomainValidationException(List.of(
                new ValidationErrorItem(field, "ACCOUNTING_MAPPING_INCOMPLETE", message)
        ));
    }

    private static String generateEntryNumber(String prefix, LocalDate date, UUID entryId) {
        return String.format(
                "%s-%04d%02d-%s",
                prefix,
                date.getYear(),
                date.getMonthValue(),
                entryId.toString().substring(0, 8).toUpperCase(Locale.ROOT)
        );
    }

    private record PostingSettings(
            boolean autoPostingEnabled,
            String regime,
            UUID payablesControlAccountId,
            UUID receivablesControlAccountId,
            UUID interestExpenseAccountId,
            UUID interestRevenueAccountId,
            UUID discountReceivedAccountId,
            UUID discountGrantedAccountId
    ) {}

    private record ResolvedAcc(UUID id, String code, String name) {}

    private record ResolvedCostCenter(UUID id, String code) {}

    private record AutoLine(ResolvedAcc account, ResolvedCostCenter costCenter, String description, Money debit, Money credit) {}
}
