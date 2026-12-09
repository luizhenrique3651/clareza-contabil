package br.com.mouraoclareza.integration;

import br.com.mouraoclareza.accounting.application.AccountingService;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingAccountView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingPeriodListResponse;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingPeriodView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CloseAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateAccountingAccountRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryLineRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntryDetailView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntrySummaryView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReopenAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReverseJournalEntryRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService.ContextSelection;
import br.com.mouraoclareza.iam.domain.AccessRow;
import br.com.mouraoclareza.iam.domain.IdentitySummary;
import br.com.mouraoclareza.shared.exception.AuthorizationException;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import br.com.mouraoclareza.shared.exception.ResourceConflictException;
import br.com.mouraoclareza.shared.exception.ResourceNotFoundException;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.IdempotentResult;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.RlsTransactionExecutor;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Testes de integração PostgreSQL 16 + Flyway V1..V10 + RLS para o Motor Contábil (CLZ-020 / ADR-004).
 */
@SpringBootTest
@Testcontainers(disabledWithoutDocker = true)
class AccountingEngineIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("clareza_accounting_test")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void registerDataSourceProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired
    private DataSource dataSource;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private RlsTransactionExecutor rlsExecutor;

    @Autowired
    private IdentityAccessDirectoryService identityAccessDirectoryService;

    @Autowired
    private AccountingService accountingService;

    @Test
    @DisplayName("Deve executar ciclo completo de Plano de Contas, Partidas Dobradas, Estorno com conta inativada, Períodos e RLS")
    void shouldExecuteFullDoubleEntryAccountingEngineUnderRls() {
        ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
                new ClassPathResource("db/seed/seed.sql"),
                new ClassPathResource("db/seed/phase-zero-seed.sql")
        );
        populator.execute(dataSource);

        UUID tenantId = UUID.fromString("10000000-0000-4000-8000-000000000001");
        UUID companyId = UUID.fromString("20000000-0000-4000-8000-000000000001");
        UUID branchId = UUID.fromString("30000000-0000-4000-8000-000000000001");
        UUID otherBranchId = UUID.fromString("30000000-0000-4000-8000-000000000002");

        List<AccessRow> rows = identityAccessDirectoryService.fetchAccessRowsByEmail("ana.horizonte@example.invalid");
        IdentitySummary summary = identityAccessDirectoryService.summarizeIdentityAccess(
                rows,
                new ContextSelection(null, companyId, branchId)
        );
        AuthenticatedTenantContext ctx = identityAccessDirectoryService.toAuthenticatedContext(
                summary,
                "req-accounting-001",
                true
        );

        // Guard explícito BRANCH -> 403 em mutações de accounts e accounting_periods
        AuthenticatedTenantContext branchOnlyCtx = new AuthenticatedTenantContext(
                tenantId,
                ctx.userId(),
                ctx.userEmail(),
                ctx.userName(),
                "ACCOUNTANT",
                false,
                List.of(),
                List.of(branchId),
                companyId,
                branchId,
                Set.of("accounting.manage", "accounting.read", "accounting.write", "accounting.periods.manage"),
                "req-branch-guard"
        );
        TenantContextHolder.runWithContext(branchOnlyCtx, () -> {
            assertThrows(AuthorizationException.class, () ->
                    accountingService.createAccount("idem-acc-branch-403", new CreateAccountingAccountRequest(
                            null, "1.9", "Bloqueado", "ASSET", "DEBIT", null, false
                    ))
            );
            assertThrows(AuthorizationException.class, () ->
                    accountingService.closePeriod(2026, 6, "idem-period-branch-403", new CloseAccountingPeriodRequest("N/A"))
            );
        });

        final UUID[] cashAccountHolder = new UUID[1];
        final UUID[] postedEntryHolder = new UUID[1];

        TenantContextHolder.runWithContext(ctx, () -> {
            // 1. Plano de Contas: parentId inexistente -> 404
            assertThrows(ResourceNotFoundException.class, () ->
                    accountingService.createAccount("idem-acc-parent-404", new CreateAccountingAccountRequest(
                            UUID.randomUUID(), "1.1.01", "Subconta", "ASSET", "DEBIT", null, true
                    ))
            );

            // Cria conta sintética e analíticas (Ativo + Receita)
            IdempotentResult<AccountingAccountView> synthAsset = accountingService.createAccount(
                    "idem-acc-synth-001",
                    new CreateAccountingAccountRequest(null, "1.1", "Ativo Circulante", "ASSET", "DEBIT", null, false)
            );
            assertEquals(201, synthAsset.status());
            assertFalse(synthAsset.replayed());

            // Replay idempotente
            IdempotentResult<AccountingAccountView> synthReplay = accountingService.createAccount(
                    "idem-acc-synth-001",
                    new CreateAccountingAccountRequest(null, "1.1", "Ativo Circulante", "ASSET", "DEBIT", null, false)
            );
            assertTrue(synthReplay.replayed());
            assertEquals(synthAsset.body().id(), synthReplay.body().id());

            IdempotentResult<AccountingAccountView> cashAccount = accountingService.createAccount(
                    "idem-acc-cash-001",
                    new CreateAccountingAccountRequest(synthAsset.body().id(), "1.1.01.001", "Caixa Geral", "ASSET", "DEBIT", null, true)
            );
            cashAccountHolder[0] = cashAccount.body().id();
            IdempotentResult<AccountingAccountView> revenueAccount = accountingService.createAccount(
                    "idem-acc-rev-001",
                    new CreateAccountingAccountRequest(null, "3.1.01.001", "Receita de Serviços", "REVENUE", "CREDIT", "GROSS_REVENUE", true)
            );

            // Listagem keyset de contas
            CursorPageResponse<AccountingAccountView> accPage1 = accountingService.listAccounts(null, null, false, null, 2);
            assertEquals(2, accPage1.items().size());
            assertTrue(accPage1.pageInfo().hasNextPage());
            CursorPageResponse<AccountingAccountView> accPage2 = accountingService.listAccounts(null, null, false, accPage1.pageInfo().nextCursor(), 2);
            assertFalse(accPage2.items().isEmpty());

            // 2. Lançamento DRAFT -> POSTED
            LocalDate juneDate = LocalDate.of(2026, 6, 10);
            IdempotentResult<JournalEntryDetailView> draftRes = accountingService.createEntry(
                    "idem-je-draft-001",
                    new CreateJournalEntryRequest(
                            branchId,
                            null,
                            juneDate,
                            "Prestação de serviço em rascunho",
                            "MANUAL",
                            null,
                            false,
                            List.of(
                                    new CreateJournalEntryLineRequest(cashAccount.body().id(), null, "Débito caixa", "500.0000", "0.0000"),
                                    new CreateJournalEntryLineRequest(revenueAccount.body().id(), null, "Crédito receita", "0.0000", "500.0000")
                            )
                    )
            );
            assertEquals(201, draftRes.status());
            assertEquals("DRAFT", draftRes.body().status());

            // Bloqueio de fechamento enquanto houver DRAFT na competência 2026-06
            ResourceConflictException draftBlock = assertThrows(ResourceConflictException.class, () ->
                    accountingService.closePeriod(2026, 6, "idem-close-draft-block", null)
            );
            assertEquals("ACCOUNTING_PERIOD_HAS_DRAFTS", draftBlock.getCode());

            // Posta o DRAFT -> POSTED
            IdempotentResult<JournalEntryDetailView> postedRes = accountingService.postEntry(
                    draftRes.body().id(),
                    "idem-je-post-001"
            );
            postedEntryHolder[0] = postedRes.body().id();
            assertEquals(200, postedRes.status());
            assertEquals("POSTED", postedRes.body().status());
            assertNotNull(postedRes.body().postedAt());

            // Bloqueia mutação estrutural de conta já usada em journal_entry_lines (trigger V10)
            assertThrows(DataIntegrityViolationException.class, () ->
                    rlsExecutor.executeInTenantTransaction(ctx, () ->
                            jdbcTemplate.update(
                                    "UPDATE accounts SET code = '1.1.01.999' WHERE id = ? AND tenant_id = ? AND company_id = ?",
                                    cashAccount.body().id(), tenantId, companyId
                            )
                    )
            );

            // Inativa a conta de receita após postagem e comprova que estorno ainda funciona (exceção controlada V10)
            rlsExecutor.executeInTenantTransaction(ctx, () ->
                    jdbcTemplate.update(
                            "UPDATE accounts SET is_active = false WHERE id = ? AND tenant_id = ? AND company_id = ?",
                            revenueAccount.body().id(), tenantId, companyId
                    )
            );

            // Novo lançamento na conta inativada deve falhar
            assertThrows(DomainValidationException.class, () ->
                    accountingService.createEntry(
                            "idem-je-inactive-acc",
                            new CreateJournalEntryRequest(
                                    branchId, null, juneDate, "Tentativa em conta inativa", "MANUAL", null, true,
                                    List.of(
                                            new CreateJournalEntryLineRequest(cashAccount.body().id(), null, null, "100.0000", "0.0000"),
                                            new CreateJournalEntryLineRequest(revenueAccount.body().id(), null, null, "0.0000", "100.0000")
                                    )
                            )
                    )
            );

            // Estorno em 2026-06 mesmo com revenueAccount inativa deve funcionar e manter branch_id
            IdempotentResult<JournalEntryDetailView> reversalRes = accountingService.reverseEntry(
                    postedRes.body().id(),
                    "idem-je-rev-001",
                    new ReverseJournalEntryRequest("Estorno por cancelamento de nota", LocalDate.of(2026, 6, 20), null)
            );
            assertEquals(201, reversalRes.status());
            assertEquals("POSTED", reversalRes.body().status());
            assertEquals("REVERSAL", reversalRes.body().sourceType());
            assertEquals(postedRes.body().id(), reversalRes.body().reversesEntryId());
            assertEquals(branchId, reversalRes.body().branchId());

            JournalEntryDetailView originalAfterRev = accountingService.getEntryById(postedRes.body().id());
            assertEquals("REVERSED", originalAfterRev.status());

            // 3. Períodos: OPEN -> CLOSED -> bloqueia criação em 2026-06 -> REOPENED -> permite -> CLOSED
            IdempotentResult<AccountingPeriodView> closedPeriod = accountingService.closePeriod(
                    2026, 6, "idem-close-2026-06", new CloseAccountingPeriodRequest("Fechamento mensal")
            );
            assertEquals("CLOSED", closedPeriod.body().status());

            ResourceConflictException closedErr = assertThrows(ResourceConflictException.class, () ->
                    accountingService.createEntry(
                            "idem-je-closed-month",
                            new CreateJournalEntryRequest(
                                    branchId, null, LocalDate.of(2026, 6, 25), "Lançamento em mês fechado", "MANUAL", null, true,
                                    List.of(
                                            new CreateJournalEntryLineRequest(cashAccount.body().id(), null, null, "50.0000", "0.0000"),
                                            new CreateJournalEntryLineRequest(cashAccount.body().id(), null, null, "0.0000", "50.0000")
                                    )
                            )
                    )
            );
            assertEquals("ACCOUNTING_PERIOD_CLOSED", closedErr.getCode());

            IdempotentResult<AccountingPeriodView> reopenedPeriod = accountingService.reopenPeriod(
                    2026, 6, "idem-reopen-2026-06", new ReopenAccountingPeriodRequest("Reabertura para lançamento de ajuste")
            );
            assertEquals("REOPENED", reopenedPeriod.body().status());

            AccountingPeriodListResponse periodsList = accountingService.listPeriods(2026, "REOPENED");
            assertEquals(1, periodsList.items().size());

            IdempotentResult<AccountingPeriodView> reclosedPeriod = accountingService.closePeriod(
                    2026, 6, "idem-reclose-2026-06", null
            );
            assertEquals("CLOSED", reclosedPeriod.body().status());

            // Keyset pagination em GET /entries
            CursorPageResponse<JournalEntrySummaryView> entriesPage = accountingService.listEntries(null, null, null, null, null, null, 1);
            assertEquals(1, entriesPage.items().size());
            assertTrue(entriesPage.pageInfo().hasNextPage());
            CursorPageResponse<JournalEntrySummaryView> entriesPage2 = accountingService.listEntries(
                    null, null, null, null, null, entriesPage.pageInfo().nextCursor(), 1
            );
            assertEquals(1, entriesPage2.items().size());
        });

        UUID createdCashAccountId = cashAccountHolder[0];
        UUID createdPostedEntryId = postedEntryHolder[0];

        // 4. Isolamento cross-tenant (tenant 2 não enxerga contas, lançamentos ou períodos do tenant 1)
        List<AccessRow> tenant2Rows = identityAccessDirectoryService.fetchAccessRowsByEmail("bruno.atlantico@example.invalid");
        IdentitySummary tenant2Summary = identityAccessDirectoryService.summarizeIdentityAccess(
                tenant2Rows,
                new ContextSelection(null, UUID.fromString("20000000-0000-4000-8000-000000000002"), otherBranchId)
        );
        AuthenticatedTenantContext tenant2Ctx = identityAccessDirectoryService.toAuthenticatedContext(
                tenant2Summary,
                "req-accounting-tenant2",
                true
        );
        TenantContextHolder.runWithContext(tenant2Ctx, () -> {
            assertTrue(accountingService.listAccounts(null, null, true, null, 10).items().isEmpty());
            assertTrue(accountingService.listPeriods(null, null).items().isEmpty());
            assertThrows(ResourceNotFoundException.class, () -> accountingService.getAccountById(createdCashAccountId));
            assertThrows(ResourceNotFoundException.class, () -> accountingService.getEntryById(createdPostedEntryId));
            assertTrue(accountingService.listEntries(null, null, null, null, null, null, 50).items().stream()
                    .noneMatch(e -> e.id().equals(createdPostedEntryId)));
        });

        // 5. Isolamento cross-branch dentro da mesma empresa
        UUID secondBranchId = UUID.randomUUID();
        jdbcTemplate.update(
                "INSERT INTO branches (id, tenant_id, company_id, code, name, tax_id) VALUES (?, ?, ?, 'FILIAL-02', 'Filial Secundária', '00.000.000/0002-02')",
                secondBranchId, tenantId, companyId
        );
        AuthenticatedTenantContext secondBranchCtx = new AuthenticatedTenantContext(
                tenantId,
                ctx.userId(),
                ctx.userEmail(),
                ctx.userName(),
                ctx.roleCode(),
                ctx.tenantWideAccess(),
                ctx.allowedCompanyIds(),
                List.of(branchId, secondBranchId),
                companyId,
                secondBranchId,
                ctx.permissions(),
                "req-accounting-branch2"
        );
        TenantContextHolder.runWithContext(secondBranchCtx, () -> {
            CursorPageResponse<JournalEntrySummaryView> branch2Entries = accountingService.listEntries(
                    null, null, null, null, null, null, 10
            );
            assertTrue(branch2Entries.items().isEmpty());
        });
    }
}
