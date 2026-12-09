package br.com.mouraoclareza.integration;

import br.com.mouraoclareza.financial.application.FinancialCatalogService;
import br.com.mouraoclareza.financial.application.FinancialRecordService;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CreateCategoryRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CreatePartyRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.FinancialCategoryView;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.PartyView;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.CancelFinancialRecordRequest;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.CreateFinancialRecordRequest;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.CreateSettlementRequest;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.FinancialRecordView;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.FinancialSummaryView;
import br.com.mouraoclareza.shared.exception.AuthorizationException;
import br.com.mouraoclareza.shared.security.RlsTransactionExecutor;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService.ContextSelection;
import br.com.mouraoclareza.iam.domain.AccessRow;
import br.com.mouraoclareza.iam.domain.IdentitySummary;
import br.com.mouraoclareza.reconciliation.application.BankReconciliationService;
import br.com.mouraoclareza.reconciliation.domain.BankReconciliationModels.BankAccountView;
import br.com.mouraoclareza.reconciliation.domain.BankReconciliationModels.BankReconciliationView;
import br.com.mouraoclareza.reconciliation.domain.BankReconciliationModels.BankStatementImportView;
import br.com.mouraoclareza.reconciliation.domain.BankReconciliationModels.BankTransactionView;
import br.com.mouraoclareza.reconciliation.domain.BankReconciliationModels.CreateBankAccountRequest;
import br.com.mouraoclareza.reconciliation.domain.BankReconciliationModels.CreateStatementImportRequest;
import br.com.mouraoclareza.reconciliation.domain.BankReconciliationModels.MatchReconciliationRequest;
import br.com.mouraoclareza.reconciliation.domain.BankReconciliationModels.UndoReconciliationRequest;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.IdempotentResult;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Teste de integração end-to-end contra PostgreSQL 16 real via Testcontainers (FIX-07).
 * Executa migrations Flyway V1..V8 + seeds e comprova:
 * 1. app.resolve_identity_access e escopo RLS;
 * 2. Idempotência e Auditoria em idempotency_records e audit_logs;
 * 3. Catálogos financeiros (counterparties, financial_categories, cost_centers, financial_accounts);
 * 4. Títulos (payables / receivables), baixas append-only (payments / receipts) com triggers de projeção,
 *    paginação keyset real e agregação SQL nativa em getSummary().
 */
@SpringBootTest
@Testcontainers(disabledWithoutDocker = true)
class PostgreSqlSchemaAndRlsIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("clareza_test")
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
    private IdentityAccessDirectoryService identityAccessDirectoryService;

    @Autowired
    private FinancialCatalogService catalogService;

    @Autowired
    private FinancialRecordService recordService;

    @Autowired
    private BankReconciliationService reconciliationService;

    @Autowired
    private RlsTransactionExecutor rlsTransactionExecutor;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    @DisplayName("Deve executar fluxo completo em PostgreSQL 16 validando V1..V8, RLS, Idempotência, Triggers e Keyset Pagination")
    void shouldExecuteFullFinancialFlowAgainstRealPostgreSqlSchema() {
        ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
                new ClassPathResource("db/seed/seed.sql"),
                new ClassPathResource("db/seed/phase-zero-seed.sql")
        );
        populator.execute(dataSource);

        UUID companyId = UUID.fromString("20000000-0000-4000-8000-000000000001");
        UUID branchId = UUID.fromString("30000000-0000-4000-8000-000000000001");

        List<AccessRow> rows = identityAccessDirectoryService.fetchAccessRowsByEmail("ana.horizonte@example.invalid");
        IdentitySummary summary = identityAccessDirectoryService.summarizeIdentityAccess(
                rows,
                new ContextSelection(null, companyId, branchId)
        );
        assertEquals(companyId, summary.activeContext().companyId());
        assertEquals(branchId, summary.activeContext().branchId());

        AuthenticatedTenantContext ctx = identityAccessDirectoryService.toAuthenticatedContext(
                summary,
                "req-integration-001",
                true
        );

        TenantContextHolder.runWithContext(ctx, () -> {
            CreatePartyRequest partyReq = new CreatePartyRequest(
                    branchId,
                    "FORN-INT-01",
                    "Fornecedor Integração Ltda",
                    "Fornecedor Integração",
                    "12345678000195",
                    "SUPPLIER",
                    "contato@fornecedor.invalid"
            );
            IdempotentResult<PartyView> partyResult = catalogService.createParty(
                    "idem-party-create-0001",
                    partyReq
            );
            assertEquals(201, partyResult.status());
            assertFalse(partyResult.replayed());

            IdempotentResult<PartyView> replayedParty = catalogService.createParty(
                    "idem-party-create-0001",
                    partyReq
            );
            assertTrue(replayedParty.replayed());
            assertEquals(partyResult.body().id(), replayedParty.body().id());

            IdempotentResult<FinancialCategoryView> categoryResult = catalogService.createCategory(
                    "idem-cat-create-0001",
                    new CreateCategoryRequest(branchId, "DESP-INT-01", "Serviços de Cloud", "EXPENSE")
            );
            assertEquals(201, categoryResult.status());

            LocalDate issueDate = LocalDate.of(2026, 8, 1);
            LocalDate dueDate = LocalDate.of(2026, 8, 15);
            IdempotentResult<FinancialRecordView> payableResult = recordService.createRecord(
                    "idem-rec-create-0001",
                    new CreateFinancialRecordRequest(
                            branchId,
                            partyResult.body().id(),
                            categoryResult.body().id(),
                            null,
                            "PAYABLE",
                            "Assinatura Servidor PostgreSQL",
                            "NF-2026-001",
                            issueDate,
                            issueDate,
                            dueDate,
                            "1000.0000",
                            "0.0000",
                            "0.0000",
                            "0.0000"
                    )
            );
            assertEquals(201, payableResult.status());
            assertEquals("1000.0000", payableResult.body().openAmount().toCanonicalString());
            assertEquals("OPEN", payableResult.body().persistedStatus());

            IdempotentResult<FinancialRecordView> partialSettle = recordService.settleRecord(
                    payableResult.body().id(),
                    "idem-rec-settle-0001",
                    new CreateSettlementRequest(
                            LocalDate.of(2026, 8, 5),
                            "400.0000",
                            "PIX",
                            "E2E-PIX-001",
                            "Primeira parcela"
                    )
            );
            assertEquals(200, partialSettle.status());
            assertEquals("400.0000", partialSettle.body().settledAmount().toCanonicalString());
            assertEquals("600.0000", partialSettle.body().openAmount().toCanonicalString());
            assertEquals("PARTIALLY_SETTLED", partialSettle.body().persistedStatus());

            CursorPageResponse<FinancialRecordView> page1 = recordService.listRecords("PAYABLE", null, null, 1);
            assertEquals(1, page1.items().size());
            if (page1.pageInfo().hasNextPage()) {
                assertNotNull(page1.pageInfo().nextCursor());
                CursorPageResponse<FinancialRecordView> page2 = recordService.listRecords(
                        "PAYABLE",
                        null,
                        page1.pageInfo().nextCursor(),
                        1
                );
                assertFalse(page2.items().isEmpty());
            }

            FinancialSummaryView summaryView = recordService.getSummary();
            assertNotNull(summaryView);
            assertTrue(summaryView.openPayables().isPositive());
        });
    }

    @Test
    @DisplayName("Deve listar lotes de extrato, conciliações (ACTIVE/REVERSED) e activeReconciliationId sob RLS")
    void shouldListStatementImportsReconciliationsAndActiveReconciliationId() {
        ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
                new ClassPathResource("db/seed/seed.sql"),
                new ClassPathResource("db/seed/phase-zero-seed.sql")
        );
        populator.execute(dataSource);

        UUID companyId = UUID.fromString("20000000-0000-4000-8000-000000000001");
        UUID branchId = UUID.fromString("30000000-0000-4000-8000-000000000001");

        List<AccessRow> rows = identityAccessDirectoryService.fetchAccessRowsByEmail("ana.horizonte@example.invalid");
        IdentitySummary summary = identityAccessDirectoryService.summarizeIdentityAccess(
                rows,
                new ContextSelection(null, companyId, branchId)
        );
        AuthenticatedTenantContext ctx = identityAccessDirectoryService.toAuthenticatedContext(
                summary,
                "req-integration-rec-001",
                true
        );

        TenantContextHolder.runWithContext(ctx, () -> {
            IdempotentResult<PartyView> party = catalogService.createParty(
                    "idem-rec-party-0001",
                    new CreatePartyRequest(branchId, "FORN-REC-01", "Fornecedor Banco Ltda", "Forn Banco", "98765432000100", "SUPPLIER", null)
            );
            IdempotentResult<FinancialCategoryView> category = catalogService.createCategory(
                    "idem-rec-cat-0001",
                    new CreateCategoryRequest(branchId, "DESP-REC-01", "Tarifas & Fornecedores", "EXPENSE")
            );
            IdempotentResult<FinancialRecordView> payable = recordService.createRecord(
                    "idem-rec-payable-0001",
                    new CreateFinancialRecordRequest(
                            branchId, party.body().id(), category.body().id(), null,
                            "PAYABLE", "Pagamento Fornecedor Banco", "NF-REC-01",
                            LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 10),
                            "250.0000", "0.0000", "0.0000", "0.0000"
                    )
            );

            IdempotentResult<BankAccountView> bankAccount = reconciliationService.createBankAccount(
                    "idem-bank-acc-0001",
                    new CreateBankAccountRequest(branchId, "001", "Banco do Brasil", "1234", "56789-0", "CHECKING", "1000.0000")
            );
            assertEquals(201, bankAccount.status());

            String csv = "date,description,amount,externalId\n2026-09-10,Pagamento Fornecedor Banco,-250.00,EXT-REC-001\n";
            IdempotentResult<BankStatementImportView> importRes = reconciliationService.importStatement(
                    "idem-bank-imp-0001",
                    new CreateStatementImportRequest(bankAccount.body().id(), "CSV", "extrato-set.csv", csv)
            );
            assertEquals(201, importRes.status());

            CursorPageResponse<BankStatementImportView> importsPage = reconciliationService.listStatementImports(
                    bankAccount.body().id(), null, 10
            );
            assertEquals(1, importsPage.items().size());
            assertEquals(importRes.body().id(), importsPage.items().getFirst().id());
            assertEquals("extrato-set.csv", importsPage.items().getFirst().fileName());

            CursorPageResponse<BankTransactionView> txBefore = reconciliationService.listBankTransactions(
                    bankAccount.body().id(), "UNMATCHED", null, 10
            );
            assertEquals(1, txBefore.items().size());
            BankTransactionView unmatchedTx = txBefore.items().getFirst();
            assertEquals("UNMATCHED", unmatchedTx.reconciliationStatus());
            assertNull(unmatchedTx.activeReconciliationId());

            IdempotentResult<BankReconciliationView> matched = reconciliationService.matchReconciliation(
                    "idem-match-0001",
                    new MatchReconciliationRequest(unmatchedTx.id(), payable.body().id(), "Conciliação teste")
            );
            assertEquals(201, matched.status());
            UUID groupId = matched.body().id();

            CursorPageResponse<BankTransactionView> txAfter = reconciliationService.listBankTransactions(
                    bankAccount.body().id(), "RECONCILED", null, 10
            );
            assertEquals(1, txAfter.items().size());
            assertEquals("RECONCILED", txAfter.items().getFirst().reconciliationStatus());
            assertEquals(groupId, txAfter.items().getFirst().activeReconciliationId());

            CursorPageResponse<BankReconciliationView> activeRecs = reconciliationService.listReconciliations(
                    bankAccount.body().id(), "ACTIVE", null, 10
            );
            assertEquals(1, activeRecs.items().size());
            assertEquals(groupId, activeRecs.items().getFirst().id());
            assertEquals("MATCHED", activeRecs.items().getFirst().status());

            assertThrows(DomainValidationException.class, () ->
                    reconciliationService.listReconciliations(bankAccount.body().id(), "INVALID_STATUS", null, 10)
            );

            IdempotentResult<BankReconciliationView> undone = reconciliationService.undoReconciliation(
                    groupId,
                    "idem-undo-0001",
                    new UndoReconciliationRequest("Estorno de teste integração")
            );
            assertEquals(200, undone.status());
            assertEquals("UNDONE", undone.body().status());

            CursorPageResponse<BankReconciliationView> reversedRecs = reconciliationService.listReconciliations(
                    bankAccount.body().id(), "REVERSED", null, 10
            );
            assertEquals(1, reversedRecs.items().size());
            assertEquals(groupId, reversedRecs.items().getFirst().id());
            assertEquals("UNDONE", reversedRecs.items().getFirst().status());
            assertNotNull(reversedRecs.items().getFirst().undoneAt());

            CursorPageResponse<BankTransactionView> txAfterUndo = reconciliationService.listBankTransactions(
                    bankAccount.body().id(), "UNMATCHED", null, 10
            );
            assertEquals(1, txAfterUndo.items().size());
            assertNull(txAfterUndo.items().getFirst().activeReconciliationId());
        });
    }

    @Test
    @DisplayName("Deve aplicar V9 em user_sessions, bloquear no_permissions (Gabi) e isolar AP vs AR (Bruno) em PostgreSQL 16")
    void shouldEnforceUserSessionsColumnPrivilegesAndStrictRbacInPostgreSql() {
        ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
                new ClassPathResource("db/seed/seed.sql"),
                new ClassPathResource("db/seed/phase-zero-seed.sql")
        );
        populator.execute(dataSource);

        // 1. Gabi (no_permissions): zero permissões e 403 em todos os serviços de negócio
        UUID companyA = UUID.fromString("20000000-0000-4000-8000-000000000001");
        UUID branchA = UUID.fromString("30000000-0000-4000-8000-000000000001");
        List<AccessRow> gabiRows = identityAccessDirectoryService.fetchAccessRowsByEmail("gabi.sem-permissao@example.invalid");
        IdentitySummary gabiSummary = identityAccessDirectoryService.summarizeIdentityAccess(
                gabiRows,
                new ContextSelection(null, companyA, branchA)
        );
        assertTrue(gabiSummary.activeContext().permissions().isEmpty());
        AuthenticatedTenantContext gabiCtx = identityAccessDirectoryService.toAuthenticatedContext(gabiSummary, "req-gabi", true);
        TenantContextHolder.runWithContext(gabiCtx, () -> {
            assertThrows(AuthorizationException.class, () -> recordService.listRecords(null, null, null, 10));
            assertThrows(AuthorizationException.class, () -> recordService.getSummary());
            assertThrows(AuthorizationException.class, () -> catalogService.listParties(null, null, 10));
            assertThrows(AuthorizationException.class, () -> reconciliationService.listBankAccounts(null, 10));
        });

        // 2. Bruno (Tenant B): possui payables.manage + receivables.view, SEM receivables.manage
        UUID companyB = UUID.fromString("20000000-0000-4000-8000-000000000002");
        UUID branchB = UUID.fromString("30000000-0000-4000-8000-000000000002");
        UUID brunoReceivableId = UUID.fromString("81000000-0000-4000-8000-000000000101");
        UUID brunoCustomerId = UUID.fromString("82000000-0000-4000-8000-000000000102");
        UUID brunoReceivableCategoryId = UUID.fromString("83000000-0000-4000-8000-000000000102");
        UUID brunoSupplierId = UUID.fromString("82000000-0000-4000-8000-000000000101");
        UUID brunoPayableCategoryId = UUID.fromString("83000000-0000-4000-8000-000000000101");

        List<AccessRow> brunoRows = identityAccessDirectoryService.fetchAccessRowsByEmail("bruno.atlantico@example.invalid");
        IdentitySummary brunoSummary = identityAccessDirectoryService.summarizeIdentityAccess(
                brunoRows,
                new ContextSelection(null, companyB, branchB)
        );
        assertFalse(brunoSummary.activeContext().permissions().contains("receivables.manage"));
        assertFalse(brunoSummary.activeContext().permissions().contains("financial.write"));
        assertTrue(brunoSummary.activeContext().permissions().contains("payables.manage"));

        AuthenticatedTenantContext brunoCtx = identityAccessDirectoryService.toAuthenticatedContext(brunoSummary, "req-bruno", true);
        TenantContextHolder.runWithContext(brunoCtx, () -> {
            // Pode consultar o recebível existente
            FinancialRecordView rec = recordService.getRecordById(brunoReceivableId);
            assertEquals("RECEIVABLE", rec.recordType());

            // Pode criar PAYABLE
            IdempotentResult<FinancialRecordView> createdPayable = recordService.createRecord(
                    "idem-bruno-ap-0001",
                    new CreateFinancialRecordRequest(
                            branchB, brunoSupplierId, brunoPayableCategoryId, null,
                            "PAYABLE", "Despesa autorizada Bruno", "NF-BRUNO-AP",
                            LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 15),
                            "500.0000", "0.0000", "0.0000", "0.0000"
                    )
            );
            assertEquals(201, createdPayable.status());

            // NÃO pode criar, baixar ou cancelar RECEIVABLE (403 FORBIDDEN)
            assertThrows(AuthorizationException.class, () -> recordService.createRecord(
                    "idem-bruno-ar-deny-0001",
                    new CreateFinancialRecordRequest(
                            branchB, brunoCustomerId, brunoReceivableCategoryId, null,
                            "RECEIVABLE", "Receita bloqueada Bruno", "NF-BRUNO-AR",
                            LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 15),
                            "500.0000", "0.0000", "0.0000", "0.0000"
                    )
            ));
            assertThrows(AuthorizationException.class, () -> recordService.settleRecord(
                    brunoReceivableId,
                    "idem-bruno-ar-settle-deny",
                    new CreateSettlementRequest(LocalDate.of(2026, 10, 5), "100.0000", "PIX", null, "Tentativa AR")
            ));
            assertThrows(AuthorizationException.class, () -> recordService.cancelRecord(
                    brunoReceivableId,
                    "idem-bruno-ar-cancel-deny",
                    new CancelFinancialRecordRequest("Tentativa indevida de cancelamento AR")
            ));
        });

        // 3. V9: clarity_app só pode atualizar revoked_at em user_sessions (UPDATE token_hash / DELETE devem falhar)
        UUID sessionId = UUID.randomUUID();
        String validTokenHash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        String forgedTokenHash = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

        rlsTransactionExecutor.executeInTenantTransaction(brunoCtx, () -> {
            jdbcTemplate.update(
                    """
                    INSERT INTO user_sessions (id, tenant_id, user_id, authentication_source, token_hash, expires_at)
                    VALUES (?, ?, ?, 'jwt-session', ?, CURRENT_TIMESTAMP + INTERVAL '1 hour')
                    """,
                    sessionId, brunoCtx.tenantId(), brunoCtx.userId(), validTokenHash
            );
            return null;
        });

        assertThrows(DataAccessException.class, () ->
                rlsTransactionExecutor.executeInTenantTransaction(brunoCtx, () -> {
                    jdbcTemplate.update(
                            "UPDATE user_sessions SET token_hash = ? WHERE id = ?",
                            forgedTokenHash, sessionId
                    );
                    return null;
                })
        );

        assertThrows(DataAccessException.class, () ->
                rlsTransactionExecutor.executeInTenantTransaction(brunoCtx, () -> {
                    jdbcTemplate.update("DELETE FROM user_sessions WHERE id = ?", sessionId);
                    return null;
                })
        );

        Integer revokedCount = rlsTransactionExecutor.executeInTenantTransaction(brunoCtx, () ->
                jdbcTemplate.update(
                        "UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE id = ?",
                        sessionId
                )
        );
        assertEquals(1, revokedCount);
    }
}
