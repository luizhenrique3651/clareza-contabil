package br.com.mouraoclareza.integration;

import br.com.mouraoclareza.accounting.application.AccountingReportsService;
import br.com.mouraoclareza.accounting.application.AccountingService;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingAccountView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateAccountingAccountRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntrySummaryView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.AccountingPostingSettingsView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.DreReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.GeneralLedgerReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.TrialBalanceReportView;
import br.com.mouraoclareza.accounting.domain.AccountingReportModels.UpsertAccountingPostingSettingsRequest;
import br.com.mouraoclareza.financial.application.FinancialCatalogService;
import br.com.mouraoclareza.financial.application.FinancialRecordService;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CostCenterView;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CreateCategoryRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CreateCostCenterRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CreateFinancialAccountRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CreatePartyRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.FinancialAccountView;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.FinancialCategoryView;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.PartyView;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.CancelFinancialRecordRequest;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.CreateFinancialRecordRequest;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.CreateSettlementRequest;
import br.com.mouraoclareza.financial.domain.FinancialRecordModels.FinancialRecordView;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService.ContextSelection;
import br.com.mouraoclareza.iam.domain.AccessRow;
import br.com.mouraoclareza.iam.domain.IdentitySummary;
import br.com.mouraoclareza.shared.exception.AuthorizationException;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import br.com.mouraoclareza.shared.exception.InvalidContextSelectionException;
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
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Testes de integração PostgreSQL 16 + Flyway V1..V11 + RLS para CLZ-021 (Auto-Posting)
 * e CLZ-022 (Balancete, Razão multi-página com runningBalance e DRE derivada).
 */
@SpringBootTest
@Testcontainers(disabledWithoutDocker = true)
class AccountingAutoPostingAndReportsIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("clareza_reports_test")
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
    private AccountingService accountingService;

    @Autowired
    private AccountingReportsService reportsService;

    @Autowired
    private FinancialCatalogService catalogService;

    @Autowired
    private FinancialRecordService recordService;

    @Test
    @DisplayName("Deve executar CLZ-021 (ACCRUAL/CASH, desconto 100%, estorno pós-desligamento) e CLZ-022 (Balancete, Razão, DRE)")
    void shouldExecuteAutoPostingAndDerivedAccountingReports() {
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
                "req-clz021-022",
                true
        );

        // Guard BRANCH -> 403 em PUT /posting-settings
        AuthenticatedTenantContext branchOnlyCtx = new AuthenticatedTenantContext(
                tenantId, ctx.userId(), ctx.userEmail(), ctx.userName(), "ACCOUNTANT",
                false, List.of(), List.of(branchId), companyId, branchId,
                Set.of("accounting.manage", "accounting.read", "accounting.write"), "req-branch-403"
        );
        TenantContextHolder.runWithContext(branchOnlyCtx, () ->
                assertThrows(AuthorizationException.class, () ->
                        reportsService.upsertPostingSettings("idem-ps-branch-403", new UpsertAccountingPostingSettingsRequest(
                                false, "CASH", null, null, null, null, null, null
                        ))
                )
        );

        TenantContextHolder.runWithContext(ctx, () -> {
            // 0. Configuração padrão implícita e relatórios vazios (EMPTY_NO_POSTINGS, netMarginPercent = null)
            AccountingPostingSettingsView initialSettings = reportsService.getPostingSettings();
            assertFalse(initialSettings.autoPostingEnabled());
            assertEquals("CASH", initialSettings.regime());
            assertNull(initialSettings.updatedAt());

            LocalDate from = LocalDate.of(2026, 10, 1);
            LocalDate to = LocalDate.of(2026, 10, 31);
            DreReportView emptyDre = reportsService.getDre(from, to, null, true);
            assertEquals("EMPTY_NO_POSTINGS", emptyDre.dataSource());
            assertNull(emptyDre.netMarginPercent());

            // 1. Plano de Contas (sintética + analíticas para Caixa, Fornecedores, Clientes, Receita, Despesa, Juros, Desconto)
            AccountingAccountView synth = accountingService.createAccount("idem-acc-s1",
                    new CreateAccountingAccountRequest(null, "1.0", "Ativo", "ASSET", "DEBIT", null, false)).body();
            AccountingAccountView cashAcc = accountingService.createAccount("idem-acc-cash",
                    new CreateAccountingAccountRequest(synth.id(), "1.1.01", "Banco Principal", "ASSET", "DEBIT", null, true)).body();
            AccountingAccountView arCtrl = accountingService.createAccount("idem-acc-ar",
                    new CreateAccountingAccountRequest(synth.id(), "1.1.02", "Clientes a Receber", "ASSET", "DEBIT", null, true)).body();
            AccountingAccountView apCtrl = accountingService.createAccount("idem-acc-ap",
                    new CreateAccountingAccountRequest(null, "2.1.01", "Fornecedores a Pagar", "LIABILITY", "CREDIT", null, true)).body();
            AccountingAccountView revAcc = accountingService.createAccount("idem-acc-rev",
                    new CreateAccountingAccountRequest(null, "3.1.01", "Receita de Serviços", "REVENUE", "CREDIT", "GROSS_REVENUE", true)).body();
            AccountingAccountView expAcc = accountingService.createAccount("idem-acc-exp",
                    new CreateAccountingAccountRequest(null, "4.1.01", "Despesas Operacionais", "EXPENSE", "DEBIT", "OPERATING_EXPENSES", true)).body();
            AccountingAccountView intExpAcc = accountingService.createAccount("idem-acc-int-exp",
                    new CreateAccountingAccountRequest(null, "4.2.01", "Juros Passivos", "EXPENSE", "DEBIT", "FINANCIAL_EXPENSE", true)).body();
            AccountingAccountView discRecAcc = accountingService.createAccount("idem-acc-disc-rec",
                    new CreateAccountingAccountRequest(null, "3.2.01", "Descontos Obtidos", "REVENUE", "CREDIT", "FINANCIAL_REVENUE", true)).body();
            AccountingAccountView discGraAcc = accountingService.createAccount("idem-acc-disc-gra",
                    new CreateAccountingAccountRequest(null, "4.2.02", "Descontos Concedidos", "EXPENSE", "DEBIT", "FINANCIAL_EXPENSE", true)).body();

            // Conta sintética no Razão deve retornar 422 SYNTHETIC_ACCOUNT_NOT_ALLOWED
            DomainValidationException synthGlErr = assertThrows(DomainValidationException.class, () ->
                    reportsService.getGeneralLedger(synth.id(), from, to, null, null, 25)
            );
            assertTrue(synthGlErr.getErrors().stream().anyMatch(e -> "SYNTHETIC_ACCOUNT_NOT_ALLOWED".equals(e.code())));

            // Conflito X-Clareza-Branch-Id vs ?branchId -> 400 INVALID_CONTEXT_SELECTION
            assertThrows(InvalidContextSelectionException.class, () ->
                    reportsService.getTrialBalance(from, to, otherBranchId, false)
            );

            // 2. Habilita auto-posting ACCRUAL
            IdempotentResult<AccountingPostingSettingsView> settingsRes = reportsService.upsertPostingSettings(
                    "idem-ps-accrual",
                    new UpsertAccountingPostingSettingsRequest(
                            true, "ACCRUAL", apCtrl.id(), arCtrl.id(),
                            intExpAcc.id(), null, discRecAcc.id(), discGraAcc.id()
                    )
            );
            assertTrue(settingsRes.body().autoPostingEnabled());
            assertEquals("ACCRUAL", settingsRes.body().regime());

            // 3. Catálogos vinculados às contas contábeis
            PartyView supplier = catalogService.createParty("idem-p-sup",
                    new CreatePartyRequest(branchId, "SUP-01", "Fornecedor Alpha", "Alpha", "11222333000144", "SUPPLIER", null)).body();
            PartyView customer = catalogService.createParty("idem-p-cus",
                    new CreatePartyRequest(branchId, "CUS-01", "Cliente Beta", "Beta", "22333444000155", "CUSTOMER", null)).body();
            FinancialCategoryView expCat = catalogService.createCategory("idem-cat-exp",
                    new CreateCategoryRequest(branchId, "CAT-EXP", "Serviços Gerais", "EXPENSE", expAcc.id())).body();
            FinancialCategoryView revCat = catalogService.createCategory("idem-cat-rev",
                    new CreateCategoryRequest(branchId, "CAT-REV", "Honorários", "REVENUE", revAcc.id())).body();
            CostCenterView cc = catalogService.createCostCenter("idem-cc-01",
                    new CreateCostCenterRequest(branchId, "CC-ADM", "Administrativo")).body();
            FinancialAccountView bank = catalogService.createFinancialAccount("idem-fa-01",
                    new CreateFinancialAccountRequest(branchId, "FA-BB", "Banco Brasil", "CHECKING", "BRL", cashAcc.id())).body();

            // 4. Emissão ACCRUAL de Receita (1000.0000) e Despesa (400.0000 com centro de custo)
            FinancialRecordView receivable = recordService.createRecord("idem-rec-ar-1",
                    new CreateFinancialRecordRequest(
                            branchId, customer.id(), revCat.id(), cc.id(), "RECEIVABLE",
                            "Honorários Outubro", "NF-100",
                            LocalDate.of(2026, 10, 5), LocalDate.of(2026, 10, 5), LocalDate.of(2026, 10, 20),
                            "1000.0000", "0.0000", "0.0000", "0.0000"
                    )).body();
            FinancialRecordView payable = recordService.createRecord("idem-rec-ap-1",
                    new CreateFinancialRecordRequest(
                            branchId, supplier.id(), expCat.id(), cc.id(), "PAYABLE",
                            "Aluguel Outubro", "NF-200",
                            LocalDate.of(2026, 10, 6), LocalDate.of(2026, 10, 6), LocalDate.of(2026, 10, 25),
                            "400.0000", "0.0000", "0.0000", "0.0000"
                    )).body();

            // 5. Baixa de Receita com pagamento integral (1000.0000) + baixa de Despesa com juros (20.0000) e desconto 100% em outro título
            recordService.settleRecord(receivable.id(), "idem-set-ar-1",
                    new CreateSettlementRequest(LocalDate.of(2026, 10, 10), "1000.0000", "PIX", "REF-1", "Recebimento", bank.id(), "0.0000", "0.0000", "0.0000"));
            recordService.settleRecord(payable.id(), "idem-set-ap-1",
                    new CreateSettlementRequest(LocalDate.of(2026, 10, 12), "400.0000", "PIX", "REF-2", "Pagamento com juros", bank.id(), "20.0000", "0.0000", "0.0000"));

            // Desconto 100% (cash_amount = 0.0000): não pode inserir linha 0.0000 no banco!
            FinancialRecordView payableZeroCash = recordService.createRecord("idem-rec-ap-zero",
                    new CreateFinancialRecordRequest(
                            branchId, supplier.id(), expCat.id(), null, "PAYABLE",
                            "Serviço Bonificado", "NF-201",
                            LocalDate.of(2026, 10, 14), LocalDate.of(2026, 10, 14), LocalDate.of(2026, 10, 30),
                            "100.0000", "0.0000", "0.0000", "0.0000"
                    )).body();
            recordService.settleRecord(payableZeroCash.id(), "idem-set-ap-zero",
                    new CreateSettlementRequest(LocalDate.of(2026, 10, 15), "100.0000", "OTHER", null, "Desconto integral", bank.id(), "0.0000", "0.0000", "100.0000"));

            // 6. Desliga auto_posting_enabled e cancela título provisionado -> DEVE estornar mesmo assim!
            LocalDate manausToday = LocalDate.now(java.time.ZoneId.of("America/Manaus"));
            FinancialRecordView payableToCancel = recordService.createRecord("idem-rec-ap-cancel",
                    new CreateFinancialRecordRequest(
                            branchId, supplier.id(), expCat.id(), null, "PAYABLE",
                            "Provisão Cancelada", "NF-202",
                            manausToday, manausToday, manausToday.plusDays(10),
                            "50.0000", "0.0000", "0.0000", "0.0000"
                    )).body();
            reportsService.upsertPostingSettings("idem-ps-off",
                    new UpsertAccountingPostingSettingsRequest(false, "CASH", null, null, null, null, null, null));
            recordService.cancelRecord(payableToCancel.id(), "idem-cancel-ap",
                    new CancelFinancialRecordRequest("Cancelamento após desligar auto-posting"));

            // Verifica que o lançamento de provisionamento foi marcado como REVERSED
            CursorPageResponse<JournalEntrySummaryView> cancelledSourceEntries = accountingService.listEntries(
                    null, null, "REVERSED", "PAYABLE", payableToCancel.id(), null, 10
            );
            assertEquals(1, cancelledSourceEntries.items().size());

            // 7. Relatório Balancete: apenas analíticas, isBalanced == true
            TrialBalanceReportView tb = reportsService.getTrialBalance(from, to, null, false);
            assertEquals("ACCOUNTING_POSTED", tb.dataSource());
            assertTrue(tb.isBalanced());
            assertTrue(tb.rows().stream().allMatch(r -> r.isPosting()));
            assertEquals(tb.totalPeriodDebit().toCanonicalString(), tb.totalPeriodCredit().toCanonicalString());
            assertEquals(tb.totalClosingDebit().toCanonicalString(), tb.totalClosingCredit().toCanonicalString());

            // 8. Relatório Razão multi-página (limit = 1) com runningBalance acumulado
            GeneralLedgerReportView glPage1 = reportsService.getGeneralLedger(cashAcc.id(), from, to, null, null, 1);
            assertEquals("ACCOUNTING_POSTED", glPage1.dataSource());
            assertEquals(1, glPage1.items().size());
            assertTrue(glPage1.pageInfo().hasNextPage());
            assertEquals("1000.0000", glPage1.items().getFirst().runningBalance().toCanonicalString());
            assertEquals("DEBIT", glPage1.items().getFirst().runningSide());

            GeneralLedgerReportView glPage2 = reportsService.getGeneralLedger(cashAcc.id(), from, to, null, glPage1.pageInfo().nextCursor(), 1);
            assertEquals(1, glPage2.items().size());
            assertFalse(glPage2.pageInfo().hasNextPage());
            assertEquals("580.0000", glPage2.items().getFirst().runningBalance().toCanonicalString());
            assertEquals(glPage1.closingBalance().toCanonicalString(), glPage2.closingBalance().toCanonicalString());

            // 9. Relatório DRE: Receita 1000, Despesas Op 500, Rec Fin 100, Desp Fin 20 -> Lucro Líquido 580.0000 (Margem 58.0000%)
            DreReportView dre = reportsService.getDre(from, to, null, true);
            assertEquals("ACCOUNTING_POSTED", dre.dataSource());
            assertEquals("1000.0000", dre.grossRevenue().toCanonicalString());
            assertEquals("1000.0000", dre.netRevenue().toCanonicalString());
            assertEquals("500.0000", dre.operatingExpenses().toCanonicalString());
            assertEquals("500.0000", dre.operatingIncome().toCanonicalString());
            assertEquals("100.0000", dre.financialRevenue().toCanonicalString());
            assertEquals("20.0000", dre.financialExpense().toCanonicalString());
            assertEquals("80.0000", dre.financialResult().toCanonicalString());
            assertEquals("580.0000", dre.netIncome().toCanonicalString());
            assertEquals("58.0000", dre.netMarginPercent());
            assertFalse(dre.sections().getFirst().journalEntryIds().isEmpty());
        });
    }
}
