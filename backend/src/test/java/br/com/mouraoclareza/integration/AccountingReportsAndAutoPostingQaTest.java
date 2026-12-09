package br.com.mouraoclareza.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Bateria QA adversarial (HTTP MockMvc + PostgreSQL 16 + RLS) para CLZ-021 e CLZ-022:
 * - GET/PUT /api/v1/accounting/posting-settings (BRANCH -> 403, ACCRUAL sem controle -> 422,
 *   conta sintética -> 422, Idempotency-Replayed)
 * - Auto-posting opt-in (CASH baixa -> lançamento POSTED automático, estorno após desligar auto_posting_enabled)
 * - Relatórios /reports/trial-balance, /reports/general-ledger (422 sintética, keyset + runningBalance),
 *   /reports/dre (netMarginPercent=null sem receita, drill-down journalEntryIds)
 * - Isolamento cross-tenant sob RLS.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers(disabledWithoutDocker = true)
class AccountingReportsAndAutoPostingQaTest {

    private static final String ANA_EMAIL = "ana.horizonte@example.invalid";
    private static final String DIEGO_BRANCH_EMAIL = "diego.unidade@example.invalid";
    private static final String BRUNO_EMAIL = "bruno.atlantico@example.invalid";
    private static final String TENANT_1 = "10000000-0000-4000-8000-000000000001";
    private static final String COMPANY_1 = "20000000-0000-4000-8000-000000000001";
    private static final String BRANCH_1 = "30000000-0000-4000-8000-000000000001";
    private static final String TENANT_2 = "10000000-0000-4000-8000-000000000002";
    private static final String COMPANY_2 = "20000000-0000-4000-8000-000000000002";
    private static final String BRANCH_2 = "30000000-0000-4000-8000-000000000002";

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("clareza_reports_qa")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("clareza.security.allow-test-email-header", () -> "true");
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private ObjectMapper objectMapper;

    @BeforeEach
    void seedDatabase() {
        ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
                new ClassPathResource("db/seed/seed.sql"),
                new ClassPathResource("db/seed/phase-zero-seed.sql")
        );
        populator.execute(dataSource);
    }

    @Test
    @DisplayName("QA CLZ-021 + CLZ-022: Posting settings, auto-posting + estorno, Balancete, Razão keyset, DRE e RLS")
    void shouldValidatePostingSettingsAutoPostingReportsAndRls() throws Exception {
        String runId = UUID.randomUUID().toString().substring(0, 8).toUpperCase();

        // 1. Criar contas contábeis: 1 sintética, 1 banco (ASSET), 1 despesa operacional (EXPENSE/OPERATING_EXPENSES), 1 receita (REVENUE/GROSS_REVENUE)
        String synAccId = postAndReadId(
                "/api/v1/accounting/accounts",
                "idem-qa21-syn-" + runId,
                """
                {
                  "code": "QA.%s.SYN",
                  "name": "Grupo Sintético QA",
                  "accountType": "ASSET",
                  "normalSide": "DEBIT",
                  "isPosting": false
                }
                """.formatted(runId)
        );

        String bankAcctId = postAndReadId(
                "/api/v1/accounting/accounts",
                "idem-qa21-bank-" + runId,
                """
                {
                  "parentId": "%s",
                  "code": "QA.%s.BCO",
                  "name": "Banco Movimento QA",
                  "accountType": "ASSET",
                  "normalSide": "DEBIT",
                  "isPosting": true
                }
                """.formatted(synAccId, runId)
        );

        String expAcctId = postAndReadId(
                "/api/v1/accounting/accounts",
                "idem-qa21-exp-" + runId,
                """
                {
                  "code": "QA.%s.DESP",
                  "name": "Despesa Operacional QA",
                  "accountType": "EXPENSE",
                  "normalSide": "DEBIT",
                  "dreGroup": "OPERATING_EXPENSES",
                  "isPosting": true
                }
                """.formatted(runId)
        );

        String revAcctId = postAndReadId(
                "/api/v1/accounting/accounts",
                "idem-qa21-rev-" + runId,
                """
                {
                  "code": "QA.%s.REC",
                  "name": "Receita Bruta QA",
                  "accountType": "REVENUE",
                  "normalSide": "CREDIT",
                  "dreGroup": "GROSS_REVENUE",
                  "isPosting": true
                }
                """.formatted(runId)
        );

        // 2. Posting settings validações adversariais
        // 2a. BRANCH-scoped (Diego) tentando PUT /posting-settings -> 403 Forbidden
        mockMvc.perform(put("/api/v1/accounting/posting-settings")
                        .header("X-Clareza-Verified-User-Email", DIEGO_BRANCH_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .header("Idempotency-Key", "idem-qa21-branch-ps-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "autoPostingEnabled": true, "regime": "CASH" }
                                """))
                .andExpect(status().isForbidden());

        // 2b. ACCRUAL sem contas de controle -> 422
        mockMvc.perform(put("/api/v1/accounting/posting-settings")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa21-accrual-invalid-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "autoPostingEnabled": true, "regime": "ACCRUAL" }
                                """))
                .andExpect(status().isUnprocessableEntity());

        // 2c. Conta sintética em posting-settings -> 422
        mockMvc.perform(put("/api/v1/accounting/posting-settings")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa21-syn-ps-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "autoPostingEnabled": true,
                                  "regime": "CASH",
                                  "interestExpenseAccountId": "%s"
                                }
                                """.formatted(synAccId)))
                .andExpect(status().isUnprocessableEntity());

        // 2d. Habilitar CASH com idempotência e validar replay
        String cashSettingsBody = """
                { "autoPostingEnabled": true, "regime": "CASH" }
                """;
        mockMvc.perform(put("/api/v1/accounting/posting-settings")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa21-cash-on-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(cashSettingsBody))
                .andExpect(status().isOk())
                .andExpect(header().string("Idempotency-Replayed", "false"))
                .andExpect(jsonPath("$.autoPostingEnabled").value(true))
                .andExpect(jsonPath("$.regime").value("CASH"));

        mockMvc.perform(put("/api/v1/accounting/posting-settings")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa21-cash-on-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(cashSettingsBody))
                .andExpect(status().isOk())
                .andExpect(header().string("Idempotency-Replayed", "true"));

        // 3. Vincular catálogos financeiros às contas contábeis e executar baixa CASH -> gera lançamento automático
        String partyId = postAndReadId(
                "/api/v1/financial-parties",
                "idem-qa21-pty-" + runId,
                """
                {
                  "branchId": "%s",
                  "code": "QA21-PTY-%s",
                  "legalName": "Fornecedor Contábil QA",
                  "tradeName": "Forn Contábil",
                  "documentNumber": "11222333000181",
                  "partyRole": "SUPPLIER"
                }
                """.formatted(BRANCH_1, runId)
        );

        String catExpId = postAndReadId(
                "/api/v1/financial-categories",
                "idem-qa21-cat-" + runId,
                """
                {
                  "branchId": "%s",
                  "code": "QA21-CAT-%s",
                  "name": "Serviços QA",
                  "kind": "EXPENSE",
                  "accountingAccountId": "%s"
                }
                """.formatted(BRANCH_1, runId, expAcctId)
        );

        String finAcctId = postAndReadId(
                "/api/v1/financial-accounts",
                "idem-qa21-fa-" + runId,
                """
                {
                  "branchId": "%s",
                  "code": "QA21-FA-%s",
                  "name": "Conta Caixa QA",
                  "type": "CHECKING",
                  "accountingAccountId": "%s"
                }
                """.formatted(BRANCH_1, runId, bankAcctId)
        );

        String payableId = postAndReadId(
                "/api/v1/financial-records",
                "idem-qa21-pay-" + runId,
                """
                {
                  "branchId": "%s",
                  "partyId": "%s",
                  "categoryId": "%s",
                  "recordType": "PAYABLE",
                  "description": "Despesa Auto-Posting QA",
                  "documentNumber": "NF-QA21-1",
                  "issueDate": "2026-07-01",
                  "competenceDate": "2026-07-01",
                  "dueDate": "2026-07-10",
                  "principalAmount": "400.0000",
                  "discountAmount": "0.0000",
                  "interestAmount": "0.0000",
                  "fineAmount": "0.0000"
                }
                """.formatted(BRANCH_1, partyId, catExpId)
        );

        MvcResult settleRes = mockMvc.perform(post("/api/v1/financial-records/" + payableId + "/settlements")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .header("Idempotency-Key", "idem-qa21-settle-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "settlementDate": "2026-07-05",
                                  "amount": "400.0000",
                                  "paymentMethod": "PIX",
                                  "financialAccountId": "%s",
                                  "bankReference": "PIX-QA21-01"
                                }
                                """.formatted(finAcctId)))
                .andExpect(status().isOk())
                .andReturn();
        String settlementId = objectMapper.readTree(settleRes.getResponse().getContentAsString())
                .get("settlements").get(0).get("id").asText();

        // Verifica lançamento automático gerado (sourceType=PAYMENT, status=POSTED)
        MvcResult entriesRes = mockMvc.perform(get("/api/v1/accounting/entries")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("sourceType", "PAYMENT")
                        .param("sourceId", settlementId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].status").value("POSTED"))
                .andExpect(jsonPath("$.items[0].totalDebit").value("400.0000"))
                .andReturn();
        String autoEntryId = objectMapper.readTree(entriesRes.getResponse().getContentAsString())
                .get("items").get(0).get("id").asText();

        // 4. Desligar auto_posting_enabled e estornar a baixa -> DEVE gerar estorno contábil mesmo com flag desligada!
        mockMvc.perform(put("/api/v1/accounting/posting-settings")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa21-cash-off-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "autoPostingEnabled": false, "regime": "CASH" }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.autoPostingEnabled").value(false));

        mockMvc.perform(post("/api/v1/financial-records/" + payableId + "/settlements/" + settlementId + "/reverse")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .header("Idempotency-Key", "idem-qa21-rev-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "reason": "Estorno QA com auto-posting desligado" }
                                """))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/accounting/entries/" + autoEntryId)
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REVERSED"));

        // 5. DRE sem receita (apenas despesa em 2026-07? Na verdade despesa foi estornada, mas vamos postar uma despesa sem receita em 2026-05 -> netMarginPercent=null)
        postAndReadId(
                "/api/v1/accounting/entries",
                "idem-qa22-may-" + runId,
                """
                {
                  "entryDate": "2026-05-10",
                  "description": "Despesa Maio sem Receita",
                  "postImmediately": true,
                  "lines": [
                    { "accountId": "%s", "debit": "120.0000", "credit": "0.0000" },
                    { "accountId": "%s", "debit": "0.0000", "credit": "120.0000" }
                  ]
                }
                """.formatted(expAcctId, bankAcctId)
        );

        mockMvc.perform(get("/api/v1/accounting/reports/dre")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("fromDate", "2026-05-01")
                        .param("toDate", "2026-05-31"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.netMarginPercent").isEmpty())
                .andExpect(jsonPath("$.netIncome").value("-120.0000"));

        // 6. Lançar receita em 2026-07 para validar DRE com netMarginPercent != null, Balancete equilibrado e Razão keyset (limit=1)
        String revEntryId = postAndReadId(
                "/api/v1/accounting/entries",
                "idem-qa22-jul-rev-" + runId,
                """
                {
                  "entryDate": "2026-07-15",
                  "description": "Receita Julho QA",
                  "postImmediately": true,
                  "lines": [
                    { "accountId": "%s", "debit": "1000.0000", "credit": "0.0000" },
                    { "accountId": "%s", "debit": "0.0000", "credit": "1000.0000" }
                  ]
                }
                """.formatted(bankAcctId, revAcctId)
        );

        // 6a. Balancete 2026-07 -> isBalanced = true
        mockMvc.perform(get("/api/v1/accounting/reports/trial-balance")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("fromDate", "2026-07-01")
                        .param("toDate", "2026-07-31"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.isBalanced").value(true));

        // 6b. Balancete com fromDate > toDate -> 422
        mockMvc.perform(get("/api/v1/accounting/reports/trial-balance")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("fromDate", "2026-07-31")
                        .param("toDate", "2026-07-01"))
                .andExpect(status().isUnprocessableEntity());

        // 6c. Razão em conta sintética -> 422 SYNTHETIC_ACCOUNT_NOT_ALLOWED
        mockMvc.perform(get("/api/v1/accounting/reports/general-ledger")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("accountId", synAccId)
                        .param("fromDate", "2026-07-01")
                        .param("toDate", "2026-07-31"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.errors[0].code").value("SYNTHETIC_ACCOUNT_NOT_ALLOWED"));

        // 6d. Razão em bankAcctId com limit=1 -> paginação keyset multi-página com runningBalance
        MvcResult glPage1Res = mockMvc.perform(get("/api/v1/accounting/reports/general-ledger")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("accountId", bankAcctId)
                        .param("fromDate", "2026-07-01")
                        .param("toDate", "2026-07-31")
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.pageInfo.hasNextPage").value(true))
                .andReturn();
        JsonNode glPage1 = objectMapper.readTree(glPage1Res.getResponse().getContentAsString());
        String glCursor = glPage1.get("pageInfo").get("nextCursor").asText();
        assertNotNull(glCursor);

        MvcResult glPage2Res = mockMvc.perform(get("/api/v1/accounting/reports/general-ledger")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("accountId", bankAcctId)
                        .param("fromDate", "2026-07-01")
                        .param("toDate", "2026-07-31")
                        .param("cursor", glCursor)
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andReturn();
        JsonNode glPage2 = objectMapper.readTree(glPage2Res.getResponse().getContentAsString());
        assertNotEquals(
                glPage1.get("items").get(0).get("lineId").asText(),
                glPage2.get("items").get(0).get("lineId").asText()
        );

        // 6e. DRE 2026-07 -> drill-down contém revEntryId
        MvcResult dreJulRes = mockMvc.perform(get("/api/v1/accounting/reports/dre")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("fromDate", "2026-07-01")
                        .param("toDate", "2026-07-31"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.netMarginPercent").isNotEmpty())
                .andReturn();
        assertTrue(dreJulRes.getResponse().getContentAsString().contains(revEntryId));

        // 7. Isolamento Cross-Tenant RLS: Bruno (Tenant 2) não acessa conta do Tenant 1 no Razão -> 404
        mockMvc.perform(get("/api/v1/accounting/reports/general-ledger")
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_2)
                        .header("X-Clareza-Company-Id", COMPANY_2)
                        .header("X-Clareza-Branch-Id", BRANCH_2)
                        .param("accountId", bankAcctId)
                        .param("fromDate", "2026-07-01")
                        .param("toDate", "2026-07-31"))
                .andExpect(status().isNotFound());
    }

    private String postAndReadId(String path, String idempotencyKey, String body) throws Exception {
        MvcResult result = mockMvc.perform(post(path)
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", idempotencyKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andReturn();
        String id = objectMapper.readTree(result.getResponse().getContentAsString()).get("id").asText();
        assertEquals(36, id.length());
        return id;
    }
}
