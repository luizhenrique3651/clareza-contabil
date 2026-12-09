package br.com.mouraoclareza.accounting.application;

import br.com.mouraoclareza.accounting.domain.AccountingDomainPolicy;
import br.com.mouraoclareza.accounting.domain.AccountingDomainPolicy.ValidatedAccountInput;
import br.com.mouraoclareza.accounting.domain.AccountingDomainPolicy.ValidatedJournalEntryInput;
import br.com.mouraoclareza.accounting.domain.AccountingDomainPolicy.ValidatedJournalLineInput;
import br.com.mouraoclareza.accounting.domain.AccountingDomainPolicy.ValidatedReversalInput;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingAccountView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingPeriodListResponse;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingPeriodView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CloseAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateAccountingAccountRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntryDetailView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntryLineView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntrySummaryView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReopenAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReverseJournalEntryRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.PageInfo;
import br.com.mouraoclareza.shared.audit.AuditTrailService;
import br.com.mouraoclareza.shared.domain.Money;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import br.com.mouraoclareza.shared.exception.ResourceConflictException;
import br.com.mouraoclareza.shared.exception.ResourceNotFoundException;
import br.com.mouraoclareza.shared.exception.ValidationErrorItem;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.IdempotentResult;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.ResponseEnvelope;
import br.com.mouraoclareza.shared.observability.ClarezaMetrics;
import br.com.mouraoclareza.shared.pagination.BoundCursorCodec;
import br.com.mouraoclareza.shared.pagination.BoundCursorCodec.CursorScope;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.RlsTransactionExecutor;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Serviço de aplicação do Motor Contábil de Partidas Dobradas (CLZ-020 / ADR-004):
 * Plano de Contas (accounts), Lançamentos Contábeis (journal_entries / journal_entry_lines)
 * e Períodos Contábeis (accounting_periods) sob RLS, Idempotência, Auditoria e Advisory Lock.
 */
@Service
public class AccountingService {

    private static final int DEFAULT_LIMIT = 25;
    private static final int MAX_LIMIT = 100;

    private final JdbcTemplate jdbcTemplate;
    private final RlsTransactionExecutor rlsExecutor;
    private final IdempotencyExecutor idempotencyExecutor;
    private final AuditTrailService auditTrailService;
    private final Clock clock;
    private final ClarezaMetrics metrics;

    @Autowired
    public AccountingService(
            JdbcTemplate jdbcTemplate,
            RlsTransactionExecutor rlsExecutor,
            IdempotencyExecutor idempotencyExecutor,
            AuditTrailService auditTrailService,
            Clock clock,
            ClarezaMetrics metrics
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.rlsExecutor = rlsExecutor;
        this.idempotencyExecutor = idempotencyExecutor;
        this.auditTrailService = auditTrailService;
        this.clock = clock;
        this.metrics = metrics;
    }

    public AccountingService(
            JdbcTemplate jdbcTemplate,
            RlsTransactionExecutor rlsExecutor,
            IdempotencyExecutor idempotencyExecutor,
            AuditTrailService auditTrailService,
            Clock clock
    ) {
        this(jdbcTemplate, rlsExecutor, idempotencyExecutor, auditTrailService, clock, null);
    }

    public CursorPageResponse<AccountingAccountView> listAccounts(
            String accountType,
            Boolean isPosting,
            boolean includeInactive,
            String cursor,
            int rawLimit
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        int limit = clampLimit(rawLimit);
        String normalizedType = null;
        if (accountType != null && !accountType.isBlank()) {
            normalizedType = accountType.trim().toUpperCase(Locale.ROOT);
            if (!AccountingDomainPolicy.VALID_ACCOUNT_TYPES.contains(normalizedType)) {
                throw new DomainValidationException(List.of(
                        new ValidationErrorItem("accountType", "INVALID_ACCOUNT_TYPE", "Tipo de conta inválido.")
                ));
            }
        }

        Map<String, Object> filters = new LinkedHashMap<>();
        if (normalizedType != null) {
            filters.put("accountType", normalizedType);
        }
        if (isPosting != null) {
            filters.put("isPosting", isPosting);
        }
        filters.put("includeInactive", includeInactive);

        CursorScope scope = new CursorScope(
                "accounting_accounts",
                ctx.tenantId(),
                ctx.activeCompanyId(),
                null,
                "code_asc,id_asc",
                filters
        );
        Map<String, Object> cursorPos = BoundCursorCodec.decodeCursor(cursor, scope);
        String cursorCode = cursorPos == null ? null : String.valueOf(cursorPos.get("code"));
        UUID cursorId = cursorPos == null ? null : UUID.fromString(String.valueOf(cursorPos.get("id")));
        final String effectiveType = normalizedType;

        return rlsExecutor.executeInTenantTransaction(ctx, () -> {
            List<AccountingAccountView> rows = jdbcTemplate.query(
                    """
                    SELECT
                        a.id, a.tenant_id, a.company_id, a.parent_id,
                        a.code, a.name,
                        a.account_type::text AS account_type,
                        a.normal_side::text AS normal_side,
                        a.dre_group::text AS dre_group,
                        a.is_posting, a.is_active, a.created_at
                      FROM accounts a
                     WHERE a.tenant_id = ?
                       AND a.company_id = ?
                       AND a.deleted_at IS NULL
                       AND (?::boolean = true OR a.is_active = true)
                       AND (?::text IS NULL OR a.account_type::text = ?::text)
                       AND (?::boolean IS NULL OR a.is_posting = ?::boolean)
                       AND (?::text IS NULL OR (a.code, a.id) > (?::text, ?::uuid))
                     ORDER BY a.code ASC, a.id ASC
                     LIMIT ?
                    """,
                    (rs, rowNum) -> mapAccountView(rs),
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    includeInactive,
                    effectiveType,
                    effectiveType,
                    isPosting,
                    isPosting,
                    cursorCode,
                    cursorCode,
                    cursorId,
                    limit + 1
            );

            boolean hasNext = rows.size() > limit;
            List<AccountingAccountView> items = hasNext ? rows.subList(0, limit) : rows;
            String nextCursor = null;
            if (hasNext && !items.isEmpty()) {
                AccountingAccountView last = items.getLast();
                nextCursor = BoundCursorCodec.encodeCursor(scope, Map.of(
                        "code", last.code(),
                        "id", last.id().toString()
                ));
            }
            return new CursorPageResponse<>(items, new PageInfo(limit, hasNext, nextCursor));
        });
    }

    public AccountingAccountView getAccountById(UUID accountId) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        return rlsExecutor.executeInTenantTransaction(ctx, () -> {
            List<AccountingAccountView> rows = jdbcTemplate.query(
                    """
                    SELECT
                        a.id, a.tenant_id, a.company_id, a.parent_id,
                        a.code, a.name,
                        a.account_type::text AS account_type,
                        a.normal_side::text AS normal_side,
                        a.dre_group::text AS dre_group,
                        a.is_posting, a.is_active, a.created_at
                      FROM accounts a
                     WHERE a.id = ?
                       AND a.tenant_id = ?
                       AND a.company_id = ?
                       AND a.deleted_at IS NULL
                    """,
                    (rs, rowNum) -> mapAccountView(rs),
                    accountId,
                    ctx.tenantId(),
                    ctx.activeCompanyId()
            );
            if (rows.isEmpty()) {
                throw new ResourceNotFoundException("ACCOUNT_NOT_FOUND", "Conta contábil não encontrada na empresa ativa.");
            }
            return rows.getFirst();
        });
    }

    public IdempotentResult<AccountingAccountView> createAccount(
            String idempotencyKey,
            CreateAccountingAccountRequest request
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.write");
        TenantContextHolder.requireCompanyScope();
        ValidatedAccountInput input = AccountingDomainPolicy.validateCreateAccount(request);

        return rlsExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "accounting.account.create",
                        idempotencyKey,
                        request,
                        AccountingAccountView.class,
                        () -> {
                            if (input.parentId() != null) {
                                record ParentAccount(String accountType, boolean isPosting, boolean isActive, Instant deletedAt) {}
                                List<ParentAccount> parentRows = jdbcTemplate.query(
                                        """
                                        SELECT account_type::text AS account_type, is_posting, is_active, deleted_at
                                          FROM accounts
                                         WHERE id = ?
                                           AND tenant_id = ?
                                           AND company_id = ?
                                        """,
                                        (rs, rowNum) -> new ParentAccount(
                                                rs.getString("account_type"),
                                                rs.getBoolean("is_posting"),
                                                rs.getBoolean("is_active"),
                                                rs.getTimestamp("deleted_at") != null ? rs.getTimestamp("deleted_at").toInstant() : null
                                        ),
                                        input.parentId(),
                                        ctx.tenantId(),
                                        ctx.activeCompanyId()
                                );
                                if (parentRows.isEmpty() || parentRows.getFirst().deletedAt() != null) {
                                    throw new ResourceNotFoundException(
                                            "PARENT_ACCOUNT_NOT_FOUND",
                                            "Conta pai não encontrada na empresa ativa."
                                    );
                                }
                                ParentAccount parent = parentRows.getFirst();
                                if (!parent.isActive()) {
                                    throw new DomainValidationException(List.of(
                                            new ValidationErrorItem("parentId", "INACTIVE_PARENT_ACCOUNT", "Conta pai deve estar ativa.")
                                    ));
                                }
                                if (parent.isPosting()) {
                                    throw new DomainValidationException(List.of(
                                            new ValidationErrorItem("parentId", "SYNTHETIC_PARENT_REQUIRED", "Conta pai deve ser sintética (isPosting = false).")
                                    ));
                                }
                                if (!parent.accountType().equals(input.accountType())) {
                                    throw new DomainValidationException(List.of(
                                            new ValidationErrorItem("accountType", "PARENT_ACCOUNT_TYPE_MISMATCH", "Tipo da conta filha deve ser igual ao da conta pai.")
                                    ));
                                }
                            }

                            UUID id = UUID.randomUUID();
                            Instant now = Instant.now(clock);
                            try {
                                jdbcTemplate.update(
                                        """
                                        INSERT INTO accounts (
                                            id, tenant_id, company_id, parent_id, code, name,
                                            account_type, normal_side, dre_group, is_posting, is_active,
                                            created_by_id, created_at, updated_at
                                        ) VALUES (
                                            ?, ?, ?, ?, ?, ?,
                                            ?::account_type, ?::account_normal_side, ?::dre_group, ?, true,
                                            ?, ?, ?
                                        )
                                        """,
                                        id,
                                        ctx.tenantId(),
                                        ctx.activeCompanyId(),
                                        input.parentId(),
                                        input.code(),
                                        input.name(),
                                        input.accountType(),
                                        input.normalSide(),
                                        input.dreGroup(),
                                        input.isPosting(),
                                        ctx.userId(),
                                        Timestamp.from(now),
                                        Timestamp.from(now)
                                );
                            } catch (DuplicateKeyException ex) {
                                throw new ResourceConflictException(
                                        "ACCOUNTING_ACCOUNT_CONFLICT",
                                        "Já existe uma conta contábil com este código na empresa ativa."
                                );
                            }

                            AccountingAccountView created = new AccountingAccountView(
                                    id,
                                    ctx.tenantId(),
                                    ctx.activeCompanyId(),
                                    input.parentId(),
                                    input.code(),
                                    input.name(),
                                    input.accountType(),
                                    input.normalSide(),
                                    input.dreGroup(),
                                    input.isPosting(),
                                    true,
                                    now
                            );
                            auditTrailService.recordAuditLog(
                                    "accounting.account.created",
                                    "Account",
                                    id,
                                    null,
                                    null,
                                    created
                            );
                            return new ResponseEnvelope<>(201, "Account", id, created);
                        }
                )
        );
    }

    public CursorPageResponse<JournalEntrySummaryView> listEntries(
            LocalDate fromDate,
            LocalDate toDate,
            String status,
            String sourceType,
            UUID sourceId,
            String cursor,
            int rawLimit
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        int limit = clampLimit(rawLimit);

        String normalizedStatus = null;
        if (status != null && !status.isBlank()) {
            normalizedStatus = status.trim().toUpperCase(Locale.ROOT);
            if (!AccountingDomainPolicy.VALID_ENTRY_STATUSES.contains(normalizedStatus)) {
                throw new DomainValidationException(List.of(
                        new ValidationErrorItem("status", "INVALID_ENTRY_STATUS", "Status de lançamento inválido. Use DRAFT, POSTED ou REVERSED.")
                ));
            }
        }

        String normalizedSourceType = sourceType != null && !sourceType.isBlank()
                ? sourceType.trim().toUpperCase(Locale.ROOT)
                : null;

        Map<String, Object> filters = new LinkedHashMap<>();
        if (fromDate != null) {
            filters.put("fromDate", fromDate.toString());
        }
        if (toDate != null) {
            filters.put("toDate", toDate.toString());
        }
        if (normalizedStatus != null) {
            filters.put("status", normalizedStatus);
        }
        if (normalizedSourceType != null) {
            filters.put("sourceType", normalizedSourceType);
        }
        if (sourceId != null) {
            filters.put("sourceId", sourceId.toString());
        }

        CursorScope scope = new CursorScope(
                "journal_entries",
                ctx.tenantId(),
                ctx.activeCompanyId(),
                ctx.activeBranchId(),
                "entry_date_desc,entry_number_desc,id_desc",
                filters
        );
        Map<String, Object> cursorPos = BoundCursorCodec.decodeCursor(cursor, scope);
        Date cursorEntryDate = cursorPos == null ? null : Date.valueOf(String.valueOf(cursorPos.get("entryDate")));
        String cursorEntryNumber = cursorPos == null ? null : String.valueOf(cursorPos.get("entryNumber"));
        UUID cursorId = cursorPos == null ? null : UUID.fromString(String.valueOf(cursorPos.get("id")));
        final String effectiveStatus = normalizedStatus;

        return rlsExecutor.executeInTenantTransaction(ctx, () -> {
            List<JournalEntrySummaryView> rows = jdbcTemplate.query(
                    """
                    SELECT
                        je.id, je.tenant_id, je.company_id, je.branch_id,
                        je.entry_number, je.entry_date, je.description,
                        je.source_type, je.source_id,
                        je.status::text AS status,
                        je.posted_at, je.reverses_entry_id,
                        COALESCE(SUM(jel.debit), 0.0000) AS total_debit,
                        COALESCE(SUM(jel.credit), 0.0000) AS total_credit,
                        COUNT(jel.id)::int AS line_count,
                        je.created_by_id, je.created_at
                      FROM journal_entries je
                      LEFT JOIN journal_entry_lines jel
                        ON jel.tenant_id = je.tenant_id
                       AND jel.company_id = je.company_id
                       AND jel.journal_entry_id = je.id
                     WHERE je.tenant_id = ?
                       AND je.company_id = ?
                       AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                       AND (?::date IS NULL OR je.entry_date >= ?::date)
                       AND (?::date IS NULL OR je.entry_date <= ?::date)
                       AND (?::text IS NULL OR je.status::text = ?::text)
                       AND (?::text IS NULL OR je.source_type = ?::text)
                       AND (?::uuid IS NULL OR je.source_id = ?::uuid)
                       AND (?::date IS NULL OR (je.entry_date, je.entry_number, je.id) < (?::date, ?::text, ?::uuid))
                     GROUP BY je.id
                     ORDER BY je.entry_date DESC, je.entry_number DESC, je.id DESC
                     LIMIT ?
                    """,
                    (rs, rowNum) -> mapEntrySummaryView(rs),
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    ctx.activeBranchId(),
                    ctx.activeBranchId(),
                    fromDate != null ? Date.valueOf(fromDate) : null,
                    fromDate != null ? Date.valueOf(fromDate) : null,
                    toDate != null ? Date.valueOf(toDate) : null,
                    toDate != null ? Date.valueOf(toDate) : null,
                    effectiveStatus,
                    effectiveStatus,
                    normalizedSourceType,
                    normalizedSourceType,
                    sourceId,
                    sourceId,
                    cursorEntryDate,
                    cursorEntryDate,
                    cursorEntryNumber,
                    cursorId,
                    limit + 1
            );

            boolean hasNext = rows.size() > limit;
            List<JournalEntrySummaryView> items = hasNext ? rows.subList(0, limit) : rows;
            String nextCursor = null;
            if (hasNext && !items.isEmpty()) {
                JournalEntrySummaryView last = items.getLast();
                nextCursor = BoundCursorCodec.encodeCursor(scope, Map.of(
                        "entryDate", last.entryDate().toString(),
                        "entryNumber", last.entryNumber(),
                        "id", last.id().toString()
                ));
            }
            return new CursorPageResponse<>(items, new PageInfo(limit, hasNext, nextCursor));
        });
    }

    public JournalEntryDetailView getEntryById(UUID entryId) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        return rlsExecutor.executeInTenantTransaction(ctx, () -> loadEntryDetailOrThrow(ctx, entryId));
    }

    public IdempotentResult<JournalEntryDetailView> createEntry(
            String idempotencyKey,
            CreateJournalEntryRequest request
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.write");
        ValidatedJournalEntryInput input = AccountingDomainPolicy.validateCreateJournalEntry(request);
        UUID effectiveBranchId = input.branchId() != null ? input.branchId() : ctx.activeBranchId();
        if (effectiveBranchId == null) {
            TenantContextHolder.requireCompanyScope();
        }
        TenantContextHolder.assertCompanyAndBranchAccess(ctx.activeCompanyId(), effectiveBranchId);

        return rlsExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "accounting.entry.create",
                        idempotencyKey,
                        request,
                        JournalEntryDetailView.class,
                        () -> {
                            acquirePeriodLock(ctx.tenantId(), ctx.activeCompanyId(), input.entryDate());
                            assertPeriodOpen(ctx.tenantId(), ctx.activeCompanyId(), input.entryDate());

                            record ResolvedAccount(UUID id, String code, String name, boolean isPosting, boolean isActive) {}
                            Map<UUID, ResolvedAccount> resolvedAccounts = new LinkedHashMap<>();
                            for (ValidatedJournalLineInput line : input.lines()) {
                                if (!resolvedAccounts.containsKey(line.accountId())) {
                                    List<ResolvedAccount> accRows = jdbcTemplate.query(
                                            """
                                            SELECT id, code, name, is_posting, is_active, deleted_at
                                              FROM accounts
                                             WHERE id = ?
                                               AND tenant_id = ?
                                               AND company_id = ?
                                            """,
                                            (rs, rowNum) -> rs.getTimestamp("deleted_at") != null
                                                    ? null
                                                    : new ResolvedAccount(
                                                            rs.getObject("id", UUID.class),
                                                            rs.getString("code"),
                                                            rs.getString("name"),
                                                            rs.getBoolean("is_posting"),
                                                            rs.getBoolean("is_active")
                                                    ),
                                            line.accountId(),
                                            ctx.tenantId(),
                                            ctx.activeCompanyId()
                                    );
                                    if (accRows.isEmpty() || accRows.getFirst() == null) {
                                        throw new ResourceNotFoundException("ACCOUNT_NOT_FOUND", "Conta contábil não encontrada na empresa ativa.");
                                    }
                                    ResolvedAccount acc = accRows.getFirst();
                                    if (!acc.isActive()) {
                                        throw new DomainValidationException(List.of(
                                                new ValidationErrorItem("lines", "INACTIVE_ACCOUNT", "Conta contábil " + acc.code() + " está inativa.")
                                        ));
                                    }
                                    if (!acc.isPosting()) {
                                        throw new DomainValidationException(List.of(
                                                new ValidationErrorItem("lines", "NON_POSTING_ACCOUNT", "Conta contábil " + acc.code() + " é sintética e não aceita lançamentos.")
                                        ));
                                    }
                                    resolvedAccounts.put(acc.id(), acc);
                                }
                            }

                            record ResolvedCostCenter(UUID id, String code, UUID branchId, boolean isActive) {}
                            Map<UUID, ResolvedCostCenter> resolvedCostCenters = new LinkedHashMap<>();
                            for (ValidatedJournalLineInput line : input.lines()) {
                                if (line.costCenterId() != null && !resolvedCostCenters.containsKey(line.costCenterId())) {
                                    List<ResolvedCostCenter> ccRows = jdbcTemplate.query(
                                            """
                                            SELECT id, code, branch_id, is_active, deleted_at
                                              FROM cost_centers
                                             WHERE id = ?
                                               AND tenant_id = ?
                                               AND company_id = ?
                                            """,
                                            (rs, rowNum) -> rs.getTimestamp("deleted_at") != null
                                                    ? null
                                                    : new ResolvedCostCenter(
                                                            rs.getObject("id", UUID.class),
                                                            rs.getString("code"),
                                                            rs.getObject("branch_id", UUID.class),
                                                            rs.getBoolean("is_active")
                                                    ),
                                            line.costCenterId(),
                                            ctx.tenantId(),
                                            ctx.activeCompanyId()
                                    );
                                    if (ccRows.isEmpty() || ccRows.getFirst() == null) {
                                        throw new ResourceNotFoundException("COST_CENTER_NOT_FOUND", "Centro de custo não encontrado na empresa ativa.");
                                    }
                                    ResolvedCostCenter cc = ccRows.getFirst();
                                    if (!cc.isActive()) {
                                        throw new DomainValidationException(List.of(
                                                new ValidationErrorItem("lines", "INACTIVE_COST_CENTER", "Centro de custo " + cc.code() + " está inativo.")
                                        ));
                                    }
                                    if (cc.branchId() != null && !cc.branchId().equals(effectiveBranchId)) {
                                        throw new DomainValidationException(List.of(
                                                new ValidationErrorItem("lines", "COST_CENTER_BRANCH_MISMATCH", "Centro de custo pertence a outra filial.")
                                        ));
                                    }
                                    resolvedCostCenters.put(cc.id(), cc);
                                }
                            }

                            UUID entryId = UUID.randomUUID();
                            String entryNumber = input.entryNumber() != null
                                    ? input.entryNumber()
                                    : generateEntryNumber("JE", input.entryDate(), entryId);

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
                                        effectiveBranchId,
                                        entryNumber,
                                        Date.valueOf(input.entryDate()),
                                        input.description(),
                                        input.sourceType(),
                                        input.sourceId(),
                                        ctx.userId()
                                );
                            } catch (DuplicateKeyException ex) {
                                String msg = ex.getMessage() != null ? ex.getMessage() : "";
                                if (msg.contains("journal_entries_unique_source_uq")) {
                                    throw new ResourceConflictException(
                                            "JOURNAL_ENTRY_SOURCE_CONFLICT",
                                            "Já existe um lançamento contábil vinculado a esta origem."
                                    );
                                }
                                throw new ResourceConflictException(
                                        "JOURNAL_ENTRY_NUMBER_CONFLICT",
                                        "Já existe um lançamento contábil com este número na empresa ativa."
                                );
                            } catch (DataIntegrityViolationException ex) {
                                throw translatePeriodOrIntegrityException(ex);
                            }

                            for (ValidatedJournalLineInput line : input.lines()) {
                                ResolvedAccount acc = resolvedAccounts.get(line.accountId());
                                ResolvedCostCenter cc = line.costCenterId() != null
                                        ? resolvedCostCenters.get(line.costCenterId())
                                        : null;
                                try {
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
                                            line.lineNumber(),
                                            acc.id(),
                                            acc.code(),
                                            acc.name(),
                                            line.description(),
                                            line.debit().toBigDecimal(),
                                            line.credit().toBigDecimal(),
                                            cc != null ? cc.id() : null,
                                            cc != null ? cc.code() : null
                                    );
                                } catch (DataIntegrityViolationException ex) {
                                    throw translatePeriodOrIntegrityException(ex);
                                }
                            }

                            if (input.postImmediately()) {
                                Instant now = Instant.now(clock);
                                try {
                                    jdbcTemplate.update(
                                            """
                                            UPDATE journal_entries
                                               SET status = 'POSTED'::journal_entry_status,
                                                   posted_at = ?,
                                                   updated_by_id = ?
                                             WHERE id = ?
                                               AND tenant_id = ?
                                               AND company_id = ?
                                            """,
                                            Timestamp.from(now),
                                            ctx.userId(),
                                            entryId,
                                            ctx.tenantId(),
                                            ctx.activeCompanyId()
                                    );
                                } catch (DataIntegrityViolationException ex) {
                                    throw translatePeriodOrIntegrityException(ex);
                                }
                            }

                            JournalEntryDetailView detail = loadEntryDetailOrThrow(ctx, entryId);
                            if (metrics != null) {
                                metrics.recordAccountingEntry(detail.status(), "manual");
                            }
                            auditTrailService.recordAuditLog(
                                    input.postImmediately() ? "accounting.entry.posted" : "accounting.entry.draft_created",
                                    "JournalEntry",
                                    entryId,
                                    effectiveBranchId,
                                    null,
                                    detail
                            );
                            return new ResponseEnvelope<>(201, "JournalEntry", entryId, detail);
                        }
                )
        );
    }

    public IdempotentResult<JournalEntryDetailView> postEntry(UUID entryId, String idempotencyKey) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.write");

        return rlsExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "accounting.entry.post:" + entryId,
                        idempotencyKey,
                        Map.of("entryId", entryId.toString()),
                        JournalEntryDetailView.class,
                        () -> {
                            record LockedEntry(UUID id, UUID branchId, LocalDate entryDate, String status) {}
                            List<LockedEntry> rows = jdbcTemplate.query(
                                    """
                                    SELECT id, branch_id, entry_date, status::text AS status
                                      FROM journal_entries
                                     WHERE id = ?
                                       AND tenant_id = ?
                                       AND company_id = ?
                                       AND (?::uuid IS NULL OR branch_id = ?::uuid)
                                     FOR UPDATE
                                    """,
                                    (rs, rowNum) -> new LockedEntry(
                                            rs.getObject("id", UUID.class),
                                            rs.getObject("branch_id", UUID.class),
                                            rs.getDate("entry_date").toLocalDate(),
                                            rs.getString("status")
                                    ),
                                    entryId,
                                    ctx.tenantId(),
                                    ctx.activeCompanyId(),
                                    ctx.activeBranchId(),
                                    ctx.activeBranchId()
                            );
                            if (rows.isEmpty()) {
                                throw new ResourceNotFoundException("JOURNAL_ENTRY_NOT_FOUND", "Lançamento contábil não encontrado.");
                            }
                            LockedEntry entry = rows.getFirst();
                            TenantContextHolder.assertCompanyAndBranchAccess(ctx.activeCompanyId(), entry.branchId());

                            if ("POSTED".equals(entry.status())) {
                                throw new ResourceConflictException("JOURNAL_ENTRY_ALREADY_POSTED", "Lançamento contábil já está postado.");
                            }
                            if ("REVERSED".equals(entry.status())) {
                                throw new ResourceConflictException("JOURNAL_ENTRY_ALREADY_REVERSED", "Lançamento contábil já foi estornado.");
                            }

                            acquirePeriodLock(ctx.tenantId(), ctx.activeCompanyId(), entry.entryDate());
                            assertPeriodOpen(ctx.tenantId(), ctx.activeCompanyId(), entry.entryDate());

                            JournalEntryDetailView before = loadEntryDetailOrThrow(ctx, entryId);
                            if (before.lineCount() < 2
                                    || !before.totalDebit().isPositive()
                                    || before.totalDebit().compareTo(before.totalCredit()) != 0) {
                                throw new DomainValidationException(List.of(
                                        new ValidationErrorItem("lines", "UNBALANCED_JOURNAL_ENTRY", "Lançamento não possui partidas equilibradas.")
                                ));
                            }

                            Instant now = Instant.now(clock);
                            try {
                                jdbcTemplate.update(
                                        """
                                        UPDATE journal_entries
                                           SET status = 'POSTED'::journal_entry_status,
                                               posted_at = ?,
                                               updated_by_id = ?
                                         WHERE id = ?
                                           AND tenant_id = ?
                                           AND company_id = ?
                                        """,
                                        Timestamp.from(now),
                                        ctx.userId(),
                                        entryId,
                                        ctx.tenantId(),
                                        ctx.activeCompanyId()
                                );
                            } catch (DataIntegrityViolationException ex) {
                                throw translatePeriodOrIntegrityException(ex);
                            }

                            JournalEntryDetailView after = loadEntryDetailOrThrow(ctx, entryId);
                            if (metrics != null) {
                                metrics.recordAccountingEntry("POSTED", "manual");
                            }
                            auditTrailService.recordAuditLog(
                                    "accounting.entry.posted",
                                    "JournalEntry",
                                    entryId,
                                    entry.branchId(),
                                    before,
                                    after
                            );
                            return new ResponseEnvelope<>(200, "JournalEntry", entryId, after);
                        }
                )
        );
    }

    public IdempotentResult<JournalEntryDetailView> reverseEntry(
            UUID entryId,
            String idempotencyKey,
            ReverseJournalEntryRequest request
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.write");
        ValidatedReversalInput input = AccountingDomainPolicy.validateReversal(request, clock);

        return rlsExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "accounting.entry.reverse:" + entryId,
                        idempotencyKey,
                        request,
                        JournalEntryDetailView.class,
                        () -> {
                            record LockedOriginal(UUID id, UUID branchId, String entryNumber, String status) {}
                            List<LockedOriginal> origRows = jdbcTemplate.query(
                                    """
                                    SELECT id, branch_id, entry_number, status::text AS status
                                      FROM journal_entries
                                     WHERE id = ?
                                       AND tenant_id = ?
                                       AND company_id = ?
                                       AND (?::uuid IS NULL OR branch_id = ?::uuid)
                                     FOR UPDATE
                                    """,
                                    (rs, rowNum) -> new LockedOriginal(
                                            rs.getObject("id", UUID.class),
                                            rs.getObject("branch_id", UUID.class),
                                            rs.getString("entry_number"),
                                            rs.getString("status")
                                    ),
                                    entryId,
                                    ctx.tenantId(),
                                    ctx.activeCompanyId(),
                                    ctx.activeBranchId(),
                                    ctx.activeBranchId()
                            );
                            if (origRows.isEmpty()) {
                                throw new ResourceNotFoundException("JOURNAL_ENTRY_NOT_FOUND", "Lançamento contábil não encontrado.");
                            }
                            LockedOriginal orig = origRows.getFirst();
                            TenantContextHolder.assertCompanyAndBranchAccess(ctx.activeCompanyId(), orig.branchId());

                            if ("DRAFT".equals(orig.status())) {
                                throw new ResourceConflictException("JOURNAL_ENTRY_NOT_POSTED", "Somente lançamentos POSTED podem ser estornados.");
                            }
                            if ("REVERSED".equals(orig.status())) {
                                throw new ResourceConflictException("JOURNAL_ENTRY_ALREADY_REVERSED", "Lançamento contábil já foi estornado.");
                            }

                            acquirePeriodLock(ctx.tenantId(), ctx.activeCompanyId(), input.reversalDate());
                            assertPeriodOpen(ctx.tenantId(), ctx.activeCompanyId(), input.reversalDate());

                            JournalEntryDetailView originalDetail = loadEntryDetailOrThrow(ctx, entryId);
                            UUID reversalId = UUID.randomUUID();
                            String reversalNumber = input.entryNumber() != null
                                    ? input.entryNumber()
                                    : generateEntryNumber("REV", input.reversalDate(), reversalId);
                            String revDescription = "Estorno (" + orig.entryNumber() + "): " + input.reason();
                            if (revDescription.length() > 500) {
                                revDescription = revDescription.substring(0, 500);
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
                                        reversalNumber,
                                        Date.valueOf(input.reversalDate()),
                                        revDescription,
                                        orig.id(),
                                        orig.id(),
                                        ctx.userId()
                                );
                            } catch (DuplicateKeyException ex) {
                                String msg = ex.getMessage() != null ? ex.getMessage() : "";
                                if (msg.contains("journal_entries_single_reversal_uq")) {
                                    throw new ResourceConflictException("JOURNAL_ENTRY_ALREADY_REVERSED", "Lançamento contábil já possui estorno.");
                                }
                                throw new ResourceConflictException("JOURNAL_ENTRY_NUMBER_CONFLICT", "Número de lançamento de estorno já existe na empresa.");
                            } catch (DataIntegrityViolationException ex) {
                                throw translatePeriodOrIntegrityException(ex);
                            }

                            for (JournalEntryLineView origLine : originalDetail.lines()) {
                                try {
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
                                            origLine.lineNumber(),
                                            origLine.accountId(),
                                            origLine.accountCode(),
                                            origLine.accountName(),
                                            origLine.description(),
                                            origLine.credit().toBigDecimal(),
                                            origLine.debit().toBigDecimal(),
                                            origLine.costCenterId(),
                                            origLine.costCenterCode()
                                    );
                                } catch (DataIntegrityViolationException ex) {
                                    throw translatePeriodOrIntegrityException(ex);
                                }
                            }

                            Instant now = Instant.now(clock);
                            try {
                                jdbcTemplate.update(
                                        """
                                        UPDATE journal_entries
                                           SET status = 'POSTED'::journal_entry_status,
                                               posted_at = ?,
                                               updated_by_id = ?
                                         WHERE id = ?
                                           AND tenant_id = ?
                                           AND company_id = ?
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
                                         WHERE id = ?
                                           AND tenant_id = ?
                                           AND company_id = ?
                                        """,
                                        ctx.userId(),
                                        orig.id(),
                                        ctx.tenantId(),
                                        ctx.activeCompanyId()
                                );
                            } catch (DataIntegrityViolationException ex) {
                                throw translatePeriodOrIntegrityException(ex);
                            }

                            JournalEntryDetailView reversalDetail = loadEntryDetailOrThrow(ctx, reversalId);
                            if (metrics != null) {
                                metrics.recordAccountingEntry("REVERSED", "manual");
                            }
                            auditTrailService.recordAuditLog(
                                    "accounting.entry.reversed",
                                    "JournalEntry",
                                    reversalId,
                                    orig.branchId(),
                                    originalDetail,
                                    reversalDetail
                            );
                            return new ResponseEnvelope<>(201, "JournalEntry", reversalId, reversalDetail);
                        }
                )
        );
    }

    public AccountingPeriodListResponse listPeriods(Integer year, String status) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.read");
        if (year != null && (year < 2000 || year > 2100)) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("year", "INVALID_PERIOD_YEAR", "Ano contábil deve estar entre 2000 e 2100.")
            ));
        }
        String normalizedStatus = null;
        if (status != null && !status.isBlank()) {
            normalizedStatus = status.trim().toUpperCase(Locale.ROOT);
            if (!AccountingDomainPolicy.VALID_PERIOD_STATUSES.contains(normalizedStatus)) {
                throw new DomainValidationException(List.of(
                        new ValidationErrorItem("status", "INVALID_PERIOD_STATUS", "Status de período inválido. Use OPEN, CLOSED ou REOPENED.")
                ));
            }
        }
        final String effectiveStatus = normalizedStatus;

        return rlsExecutor.executeInTenantTransaction(ctx, () -> {
            List<AccountingPeriodView> items = jdbcTemplate.query(
                    """
                    SELECT
                        id, tenant_id, company_id, year, month,
                        status::text AS status,
                        closed_at, closed_by_id,
                        reopened_at, reopened_by_id, reopen_reason,
                        updated_at
                      FROM accounting_periods
                     WHERE tenant_id = ?
                       AND company_id = ?
                       AND (?::smallint IS NULL OR year = ?::smallint)
                       AND (?::text IS NULL OR status::text = ?::text)
                     ORDER BY year DESC, month DESC
                    """,
                    (rs, rowNum) -> mapPeriodView(rs),
                    ctx.tenantId(),
                    ctx.activeCompanyId(),
                    year != null ? year.shortValue() : null,
                    year != null ? year.shortValue() : null,
                    effectiveStatus,
                    effectiveStatus
            );
            return new AccountingPeriodListResponse(items);
        });
    }

    public IdempotentResult<AccountingPeriodView> closePeriod(
            int year,
            int month,
            String idempotencyKey,
            CloseAccountingPeriodRequest request
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.periods.manage");
        TenantContextHolder.requireCompanyScope();
        AccountingDomainPolicy.validatePeriodYearMonth(year, month);
        if (request != null && request.note() != null && request.note().trim().length() > 500) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("note", "INVALID_CLOSE_NOTE", "Observação de fechamento deve ter no máximo 500 caracteres.")
            ));
        }

        return rlsExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "accounting.period.close:" + year + "-" + month,
                        idempotencyKey,
                        request != null ? request : Map.of("year", year, "month", month),
                        AccountingPeriodView.class,
                        () -> {
                            acquirePeriodLock(ctx.tenantId(), ctx.activeCompanyId(), year, month);

                            List<AccountingPeriodView> existingRows = jdbcTemplate.query(
                                    """
                                    SELECT
                                        id, tenant_id, company_id, year, month,
                                        status::text AS status,
                                        closed_at, closed_by_id,
                                        reopened_at, reopened_by_id, reopen_reason,
                                        updated_at
                                      FROM accounting_periods
                                     WHERE tenant_id = ?
                                       AND company_id = ?
                                       AND year = ?
                                       AND month = ?
                                     FOR UPDATE
                                    """,
                                    (rs, rowNum) -> mapPeriodView(rs),
                                    ctx.tenantId(),
                                    ctx.activeCompanyId(),
                                    (short) year,
                                    (short) month
                            );

                            AccountingPeriodView before = existingRows.isEmpty() ? null : existingRows.getFirst();
                            if (before != null && "CLOSED".equals(before.status())) {
                                throw new ResourceConflictException(
                                        "ACCOUNTING_PERIOD_ALREADY_CLOSED",
                                        "Período contábil já está fechado."
                                );
                            }

                            Integer draftCount = jdbcTemplate.queryForObject(
                                    """
                                    SELECT COUNT(*)
                                      FROM journal_entries
                                     WHERE tenant_id = ?
                                       AND company_id = ?
                                       AND status = 'DRAFT'::journal_entry_status
                                       AND EXTRACT(YEAR FROM entry_date)::smallint = ?
                                       AND EXTRACT(MONTH FROM entry_date)::smallint = ?
                                    """,
                                    Integer.class,
                                    ctx.tenantId(),
                                    ctx.activeCompanyId(),
                                    (short) year,
                                    (short) month
                            );
                            if (draftCount != null && draftCount > 0) {
                                throw new ResourceConflictException(
                                        "ACCOUNTING_PERIOD_HAS_DRAFTS",
                                        "Não é possível fechar o período enquanto existirem lançamentos em rascunho (DRAFT)."
                                );
                            }

                            Instant now = Instant.now(clock);
                            UUID periodId;
                            try {
                                if (before == null) {
                                    periodId = UUID.randomUUID();
                                    jdbcTemplate.update(
                                            """
                                            INSERT INTO accounting_periods (
                                                id, tenant_id, company_id, year, month,
                                                status, closed_at, closed_by_id, created_by_id, updated_at
                                            ) VALUES (
                                                ?, ?, ?, ?, ?,
                                                'CLOSED'::accounting_period_status, ?, ?, ?, ?
                                            )
                                            """,
                                            periodId,
                                            ctx.tenantId(),
                                            ctx.activeCompanyId(),
                                            (short) year,
                                            (short) month,
                                            Timestamp.from(now),
                                            ctx.userId(),
                                            ctx.userId(),
                                            Timestamp.from(now)
                                    );
                                } else {
                                    periodId = before.id();
                                    jdbcTemplate.update(
                                            """
                                            UPDATE accounting_periods
                                               SET status = 'CLOSED'::accounting_period_status,
                                                   closed_at = ?,
                                                   closed_by_id = ?,
                                                   updated_by_id = ?
                                             WHERE id = ?
                                               AND tenant_id = ?
                                               AND company_id = ?
                                            """,
                                            Timestamp.from(now),
                                            ctx.userId(),
                                            ctx.userId(),
                                            periodId,
                                            ctx.tenantId(),
                                            ctx.activeCompanyId()
                                    );
                                }
                            } catch (DataIntegrityViolationException ex) {
                                throw translatePeriodOrIntegrityException(ex);
                            }

                            AccountingPeriodView after = loadPeriodOrThrow(ctx, year, month);
                            auditTrailService.recordAuditLog(
                                    "accounting.period.closed",
                                    "AccountingPeriod",
                                    periodId,
                                    null,
                                    before,
                                    after
                            );
                            return new ResponseEnvelope<>(200, "AccountingPeriod", periodId, after);
                        }
                )
        );
    }

    public IdempotentResult<AccountingPeriodView> reopenPeriod(
            int year,
            int month,
            String idempotencyKey,
            ReopenAccountingPeriodRequest request
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("accounting.periods.manage");
        TenantContextHolder.requireCompanyScope();
        AccountingDomainPolicy.validatePeriodYearMonth(year, month);
        String reason = AccountingDomainPolicy.validateReopenReason(request);

        return rlsExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "accounting.period.reopen:" + year + "-" + month,
                        idempotencyKey,
                        request,
                        AccountingPeriodView.class,
                        () -> {
                            acquirePeriodLock(ctx.tenantId(), ctx.activeCompanyId(), year, month);

                            List<AccountingPeriodView> existingRows = jdbcTemplate.query(
                                    """
                                    SELECT
                                        id, tenant_id, company_id, year, month,
                                        status::text AS status,
                                        closed_at, closed_by_id,
                                        reopened_at, reopened_by_id, reopen_reason,
                                        updated_at
                                      FROM accounting_periods
                                     WHERE tenant_id = ?
                                       AND company_id = ?
                                       AND year = ?
                                       AND month = ?
                                     FOR UPDATE
                                    """,
                                    (rs, rowNum) -> mapPeriodView(rs),
                                    ctx.tenantId(),
                                    ctx.activeCompanyId(),
                                    (short) year,
                                    (short) month
                            );

                            if (existingRows.isEmpty() || !"CLOSED".equals(existingRows.getFirst().status())) {
                                throw new ResourceConflictException(
                                        "ACCOUNTING_PERIOD_NOT_CLOSED",
                                        "Somente períodos contábeis fechados (CLOSED) podem ser reabertos."
                                );
                            }
                            AccountingPeriodView before = existingRows.getFirst();

                            Instant now = Instant.now(clock);
                            try {
                                jdbcTemplate.update(
                                        """
                                        UPDATE accounting_periods
                                           SET status = 'REOPENED'::accounting_period_status,
                                               reopened_at = ?,
                                               reopened_by_id = ?,
                                               reopen_reason = ?,
                                               updated_by_id = ?
                                         WHERE id = ?
                                           AND tenant_id = ?
                                           AND company_id = ?
                                        """,
                                        Timestamp.from(now),
                                        ctx.userId(),
                                        reason,
                                        ctx.userId(),
                                        before.id(),
                                        ctx.tenantId(),
                                        ctx.activeCompanyId()
                                );
                            } catch (DataIntegrityViolationException ex) {
                                throw translatePeriodOrIntegrityException(ex);
                            }

                            AccountingPeriodView after = loadPeriodOrThrow(ctx, year, month);
                            auditTrailService.recordAuditLog(
                                    "accounting.period.reopened",
                                    "AccountingPeriod",
                                    before.id(),
                                    null,
                                    before,
                                    after
                            );
                            return new ResponseEnvelope<>(200, "AccountingPeriod", before.id(), after);
                        }
                )
        );
    }

    private void acquirePeriodLock(UUID tenantId, UUID companyId, LocalDate date) {
        acquirePeriodLock(tenantId, companyId, date.getYear(), date.getMonthValue());
    }

    private void acquirePeriodLock(UUID tenantId, UUID companyId, int year, int month) {
        String ym = String.format("%04d-%02d", year, month);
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
                 WHERE tenant_id = ?
                   AND company_id = ?
                   AND year = ?
                   AND month = ?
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

    private JournalEntryDetailView loadEntryDetailOrThrow(AuthenticatedTenantContext ctx, UUID entryId) {
        List<JournalEntrySummaryView> headers = jdbcTemplate.query(
                """
                SELECT
                    je.id, je.tenant_id, je.company_id, je.branch_id,
                    je.entry_number, je.entry_date, je.description,
                    je.source_type, je.source_id,
                    je.status::text AS status,
                    je.posted_at, je.reverses_entry_id,
                    COALESCE(SUM(jel.debit), 0.0000) AS total_debit,
                    COALESCE(SUM(jel.credit), 0.0000) AS total_credit,
                    COUNT(jel.id)::int AS line_count,
                    je.created_by_id, je.created_at
                  FROM journal_entries je
                  LEFT JOIN journal_entry_lines jel
                    ON jel.tenant_id = je.tenant_id
                   AND jel.company_id = je.company_id
                   AND jel.journal_entry_id = je.id
                 WHERE je.id = ?
                   AND je.tenant_id = ?
                   AND je.company_id = ?
                   AND (?::uuid IS NULL OR je.branch_id = ?::uuid)
                 GROUP BY je.id
                """,
                (rs, rowNum) -> mapEntrySummaryView(rs),
                entryId,
                ctx.tenantId(),
                ctx.activeCompanyId(),
                ctx.activeBranchId(),
                ctx.activeBranchId()
        );
        if (headers.isEmpty()) {
            throw new ResourceNotFoundException("JOURNAL_ENTRY_NOT_FOUND", "Lançamento contábil não encontrado.");
        }
        JournalEntrySummaryView h = headers.getFirst();

        List<JournalEntryLineView> lines = jdbcTemplate.query(
                """
                SELECT
                    id, line_number, account_id, account_code, account_name,
                    cost_center_id, cost_center_code, description, debit, credit
                  FROM journal_entry_lines
                 WHERE tenant_id = ?
                   AND company_id = ?
                   AND journal_entry_id = ?
                 ORDER BY line_number ASC
                """,
                (rs, rowNum) -> new JournalEntryLineView(
                        rs.getObject("id", UUID.class),
                        rs.getInt("line_number"),
                        rs.getObject("account_id", UUID.class),
                        rs.getString("account_code"),
                        rs.getString("account_name"),
                        rs.getObject("cost_center_id", UUID.class),
                        rs.getString("cost_center_code"),
                        rs.getString("description"),
                        Money.ofBigDecimal(rs.getBigDecimal("debit")),
                        Money.ofBigDecimal(rs.getBigDecimal("credit"))
                ),
                ctx.tenantId(),
                ctx.activeCompanyId(),
                entryId
        );

        return new JournalEntryDetailView(
                h.id(),
                h.tenantId(),
                h.companyId(),
                h.branchId(),
                h.entryNumber(),
                h.entryDate(),
                h.description(),
                h.sourceType(),
                h.sourceId(),
                h.status(),
                h.postedAt(),
                h.reversesEntryId(),
                h.totalDebit(),
                h.totalCredit(),
                h.lineCount(),
                h.createdById(),
                h.createdAt(),
                lines
        );
    }

    private AccountingPeriodView loadPeriodOrThrow(AuthenticatedTenantContext ctx, int year, int month) {
        List<AccountingPeriodView> rows = jdbcTemplate.query(
                """
                SELECT
                    id, tenant_id, company_id, year, month,
                    status::text AS status,
                    closed_at, closed_by_id,
                    reopened_at, reopened_by_id, reopen_reason,
                    updated_at
                  FROM accounting_periods
                 WHERE tenant_id = ?
                   AND company_id = ?
                   AND year = ?
                   AND month = ?
                """,
                (rs, rowNum) -> mapPeriodView(rs),
                ctx.tenantId(),
                ctx.activeCompanyId(),
                (short) year,
                (short) month
        );
        if (rows.isEmpty()) {
            throw new ResourceNotFoundException("ACCOUNTING_PERIOD_NOT_FOUND", "Período contábil não encontrado.");
        }
        return rows.getFirst();
    }

    private RuntimeException translatePeriodOrIntegrityException(DataIntegrityViolationException ex) {
        String msg = ex.getMessage() != null ? ex.getMessage() : "";
        if (msg.contains("is closed")) {
            return new ResourceConflictException("ACCOUNTING_PERIOD_CLOSED", "Período contábil está fechado.");
        }
        if (msg.contains("pending draft journal entries")) {
            return new ResourceConflictException(
                    "ACCOUNTING_PERIOD_HAS_DRAFTS",
                    "Não é possível fechar o período enquanto existirem lançamentos em rascunho (DRAFT)."
            );
        }
        return ex;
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

    private static int clampLimit(int rawLimit) {
        if (rawLimit <= 0) {
            return DEFAULT_LIMIT;
        }
        return Math.min(rawLimit, MAX_LIMIT);
    }

    private static AccountingAccountView mapAccountView(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new AccountingAccountView(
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
        );
    }

    private static JournalEntrySummaryView mapEntrySummaryView(java.sql.ResultSet rs) throws java.sql.SQLException {
        Timestamp postedAtTs = rs.getTimestamp("posted_at");
        return new JournalEntrySummaryView(
                rs.getObject("id", UUID.class),
                rs.getObject("tenant_id", UUID.class),
                rs.getObject("company_id", UUID.class),
                rs.getObject("branch_id", UUID.class),
                rs.getString("entry_number"),
                rs.getDate("entry_date").toLocalDate(),
                rs.getString("description"),
                rs.getString("source_type"),
                rs.getObject("source_id", UUID.class),
                rs.getString("status"),
                postedAtTs != null ? postedAtTs.toInstant() : null,
                rs.getObject("reverses_entry_id", UUID.class),
                Money.ofBigDecimal(rs.getBigDecimal("total_debit")),
                Money.ofBigDecimal(rs.getBigDecimal("total_credit")),
                rs.getInt("line_count"),
                rs.getObject("created_by_id", UUID.class),
                rs.getTimestamp("created_at").toInstant()
        );
    }

    private static AccountingPeriodView mapPeriodView(java.sql.ResultSet rs) throws java.sql.SQLException {
        Timestamp closedAtTs = rs.getTimestamp("closed_at");
        Timestamp reopenedAtTs = rs.getTimestamp("reopened_at");
        return new AccountingPeriodView(
                rs.getObject("id", UUID.class),
                rs.getObject("tenant_id", UUID.class),
                rs.getObject("company_id", UUID.class),
                rs.getInt("year"),
                rs.getInt("month"),
                rs.getString("status"),
                closedAtTs != null ? closedAtTs.toInstant() : null,
                rs.getObject("closed_by_id", UUID.class),
                reopenedAtTs != null ? reopenedAtTs.toInstant() : null,
                rs.getObject("reopened_by_id", UUID.class),
                rs.getString("reopen_reason"),
                rs.getTimestamp("updated_at").toInstant()
        );
    }
}
