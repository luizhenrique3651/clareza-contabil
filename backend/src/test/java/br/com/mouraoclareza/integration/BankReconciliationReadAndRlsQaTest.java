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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Bateria QA adversarial (HTTP + PostgreSQL 16 + RLS) para leituras de conciliação bancária:
 * - GET /api/v1/bank-statement-imports (keyset, filtro bankAccountId, cursor adulterado, UUID inválido)
 * - GET /api/v1/reconciliations (status ACTIVE|REVERSED|MATCHED|UNDONE|inválido, keyset, escopo de cursor)
 * - GET /api/v1/bank-transactions (activeReconciliationId antes/depois de match e undo, anti-double-match)
 * - Isolamento cross-tenant sob RLS (clarity_app).
 */
@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers(disabledWithoutDocker = true)
class BankReconciliationReadAndRlsQaTest {

    private static final String ANA_EMAIL = "ana.horizonte@example.invalid";
    private static final String BRUNO_EMAIL = "bruno.atlantico@example.invalid";
    private static final String TENANT_1 = "10000000-0000-4000-8000-000000000001";
    private static final String COMPANY_1 = "20000000-0000-4000-8000-000000000001";
    private static final String BRANCH_1 = "30000000-0000-4000-8000-000000000001";
    private static final String TENANT_2 = "10000000-0000-4000-8000-000000000002";
    private static final String COMPANY_2 = "20000000-0000-4000-8000-000000000002";
    private static final String BRANCH_2 = "30000000-0000-4000-8000-000000000002";

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("clareza_qa_test")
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
    @DisplayName("QA: Leituras de conciliação, paginação keyset, activeReconciliationId, anti-double-match e isolamento cross-tenant")
    void shouldValidateBankReconciliationReadsAndAdversarialCases() throws Exception {
        String runId = UUID.randomUUID().toString().substring(0, 8);

        // 1. Criar Fornecedor, Categoria e 2 Títulos a Pagar
        String partyId = postJsonAndReadId(
                "/api/v1/financial-parties",
                "idem-qa-party-" + runId,
                """
                {
                  "branchId": "%s",
                  "code": "QA-FORN-%s",
                  "legalName": "Fornecedor QA Conciliação Ltda",
                  "tradeName": "Forn QA",
                  "documentNumber": "11222333000181",
                  "partyRole": "SUPPLIER"
                }
                """.formatted(BRANCH_1, runId)
        );

        String categoryId = postJsonAndReadId(
                "/api/v1/financial-categories",
                "idem-qa-cat-" + runId,
                """
                {
                  "branchId": "%s",
                  "code": "QA-CAT-%s",
                  "name": "Despesas QA Conciliação",
                  "kind": "EXPENSE"
                }
                """.formatted(BRANCH_1, runId)
        );

        String payable1Id = postJsonAndReadId(
                "/api/v1/financial-records",
                "idem-qa-pay1-" + runId,
                """
                {
                  "branchId": "%s",
                  "partyId": "%s",
                  "categoryId": "%s",
                  "recordType": "PAYABLE",
                  "description": "Título QA 1",
                  "documentNumber": "NF-QA-1",
                  "issueDate": "2026-10-01",
                  "competenceDate": "2026-10-01",
                  "dueDate": "2026-10-10",
                  "principalAmount": "150.0000",
                  "discountAmount": "0.0000",
                  "interestAmount": "0.0000",
                  "fineAmount": "0.0000"
                }
                """.formatted(BRANCH_1, partyId, categoryId)
        );

        String payable2Id = postJsonAndReadId(
                "/api/v1/financial-records",
                "idem-qa-pay2-" + runId,
                """
                {
                  "branchId": "%s",
                  "partyId": "%s",
                  "categoryId": "%s",
                  "recordType": "PAYABLE",
                  "description": "Título QA 2",
                  "documentNumber": "NF-QA-2",
                  "issueDate": "2026-10-02",
                  "competenceDate": "2026-10-02",
                  "dueDate": "2026-10-11",
                  "principalAmount": "320.0000",
                  "discountAmount": "0.0000",
                  "interestAmount": "0.0000",
                  "fineAmount": "0.0000"
                }
                """.formatted(BRANCH_1, partyId, categoryId)
        );

        // 2. Criar Conta Bancária e importar 2 lotes CSV distintos (para testar keyset pagination em bank-statement-imports)
        String bankAccountId = postJsonAndReadId(
                "/api/v1/bank-accounts",
                "idem-qa-ba-" + runId,
                """
                {
                  "branchId": "%s",
                  "bankCode": "341",
                  "bankName": "Itaú QA",
                  "agencyNumber": "0001",
                  "accountNumber": "99887-%s",
                  "accountType": "CHECKING",
                  "initialBalance": "5000.0000"
                }
                """.formatted(BRANCH_1, runId)
        );

        String csv1 = "date,description,amount,externalId\n2026-10-10,Pagamento Titulo QA 1,-150.00,EXT-QA-1-" + runId + "\n";
        String import1Id = postJsonAndReadId(
                "/api/v1/bank-statement-imports",
                "idem-qa-imp1-" + runId,
                objectMapper.writeValueAsString(new ImportPayload(bankAccountId, "CSV", "lote-1.csv", csv1))
        );

        String csv2 = "date,description,amount,externalId\n2026-10-11,Pagamento Titulo QA 2,-320.00,EXT-QA-2-" + runId + "\n";
        String import2Id = postJsonAndReadId(
                "/api/v1/bank-statement-imports",
                "idem-qa-imp2-" + runId,
                objectMapper.writeValueAsString(new ImportPayload(bankAccountId, "CSV", "lote-2.csv", csv2))
        );

        // 3. Testar GET /api/v1/bank-statement-imports com paginação keyset (limit=1)
        MvcResult impPage1Res = mockMvc.perform(get("/api/v1/bank-statement-imports")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.pageInfo.hasNextPage").value(true))
                .andReturn();

        JsonNode impPage1 = objectMapper.readTree(impPage1Res.getResponse().getContentAsString());
        String imp1ReturnedId = impPage1.get("items").get(0).get("id").asText();
        String impNextCursor = impPage1.get("pageInfo").get("nextCursor").asText();
        assertNotNull(impNextCursor);

        MvcResult impPage2Res = mockMvc.perform(get("/api/v1/bank-statement-imports")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("cursor", impNextCursor)
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.pageInfo.hasNextPage").value(false))
                .andReturn();

        JsonNode impPage2 = objectMapper.readTree(impPage2Res.getResponse().getContentAsString());
        String imp2ReturnedId = impPage2.get("items").get(0).get("id").asText();
        assertNotEquals(imp1ReturnedId, imp2ReturnedId);
        assertTrue(SetOf(import1Id, import2Id).contains(imp1ReturnedId));
        assertTrue(SetOf(import1Id, import2Id).contains(imp2ReturnedId));

        // 3a. Negativo: bankAccountId UUID inválido -> 422 INVALID_BANK_ACCOUNT_ID
        mockMvc.perform(get("/api/v1/bank-statement-imports")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", "not-a-uuid"))
                .andExpect(status().isUnprocessableEntity());

        // 3b. Adversarial: cursor adulterado ou usado fora de escopo (sem bankAccountId) -> 4xx
        mockMvc.perform(get("/api/v1/bank-statement-imports")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("cursor", impNextCursor))
                .andExpect(status().is4xxClientError());

        // 4. Listar transações UNMATCHED e validar activeReconciliationId == null
        MvcResult txUnmatchedRes = mockMvc.perform(get("/api/v1/bank-transactions")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("status", "UNMATCHED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].activeReconciliationId").isEmpty())
                .andExpect(jsonPath("$.items[1].activeReconciliationId").isEmpty())
                .andReturn();

        JsonNode txItems = objectMapper.readTree(txUnmatchedRes.getResponse().getContentAsString()).get("items");
        String tx1Id = null;
        String tx2Id = null;
        for (JsonNode item : txItems) {
            if (item.get("amount").asText().startsWith("150")) {
                tx1Id = item.get("id").asText();
            } else {
                tx2Id = item.get("id").asText();
            }
        }
        assertNotNull(tx1Id);
        assertNotNull(tx2Id);

        // 5. Match nas duas transações (comprovando correção do bug de FOR UPDATE em bank_transactions)
        String rec1Id = postJsonAndReadId(
                "/api/v1/reconciliations/match",
                "idem-qa-match1-" + runId,
                """
                {
                  "bankTransactionId": "%s",
                  "financialRecordId": "%s",
                  "notes": "Match QA 1"
                }
                """.formatted(tx1Id, payable1Id)
        );

        String rec2Id = postJsonAndReadId(
                "/api/v1/reconciliations/match",
                "idem-qa-match2-" + runId,
                """
                {
                  "bankTransactionId": "%s",
                  "financialRecordId": "%s",
                  "notes": "Match QA 2"
                }
                """.formatted(tx2Id, payable2Id)
        );

        // 5a. Adversarial: double-match na mesma transação já conciliada deve falhar (4xx)
        mockMvc.perform(post("/api/v1/reconciliations/match")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .header("Idempotency-Key", "idem-qa-double-match-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "bankTransactionId": "%s",
                                  "financialRecordId": "%s",
                                  "notes": "Tentativa double match"
                                }
                                """.formatted(tx1Id, payable1Id)))
                .andExpect(status().is4xxClientError());

        // 6. Verificar activeReconciliationId preenchido em GET /api/v1/bank-transactions?status=RECONCILED
        MvcResult txReconciledRes = mockMvc.perform(get("/api/v1/bank-transactions")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("status", "RECONCILED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andReturn();

        JsonNode reconciledItems = objectMapper.readTree(txReconciledRes.getResponse().getContentAsString()).get("items");
        for (JsonNode item : reconciledItems) {
            assertEquals("RECONCILED", item.get("reconciliationStatus").asText());
            String activeRec = item.get("activeReconciliationId").asText();
            assertFalse(activeRec.isBlank());
            assertEquals(0, item.get("suggestions").size());
            if (tx1Id.equals(item.get("id").asText())) {
                assertEquals(rec1Id, activeRec);
            } else {
                assertEquals(rec2Id, activeRec);
            }
        }

        // 7. Estornar rec1Id e validar GET /api/v1/reconciliations (ACTIVE vs REVERSED + paginação + status inválido)
        mockMvc.perform(post("/api/v1/reconciliations/" + rec1Id + "/undo")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .header("Idempotency-Key", "idem-qa-undo-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "reason": "Estorno QA para validar filtro REVERSED" }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UNDONE"));

        // 7a. status=ACTIVE -> apenas rec2Id
        mockMvc.perform(get("/api/v1/reconciliations")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("status", "ACTIVE"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(rec2Id))
                .andExpect(jsonPath("$.items[0].status").value("MATCHED"));

        // 7b. status=REVERSED -> apenas rec1Id
        mockMvc.perform(get("/api/v1/reconciliations")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("status", "REVERSED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(rec1Id))
                .andExpect(jsonPath("$.items[0].status").value("UNDONE"))
                .andExpect(jsonPath("$.items[0].undoReason").value("Estorno QA para validar filtro REVERSED"));

        // 7c. Sem status + limit=1 -> paginação keyset retorna 2 páginas distintas
        MvcResult recPage1Res = mockMvc.perform(get("/api/v1/reconciliations")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.pageInfo.hasNextPage").value(true))
                .andReturn();
        String recCursor = objectMapper.readTree(recPage1Res.getResponse().getContentAsString())
                .get("pageInfo").get("nextCursor").asText();

        mockMvc.perform(get("/api/v1/reconciliations")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("cursor", recCursor)
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.pageInfo.hasNextPage").value(false));

        // 7d. Adversarial: cursor de reconciliations sem filtro reutilizado com status=ACTIVE -> 4xx
        mockMvc.perform(get("/api/v1/reconciliations")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("status", "ACTIVE")
                        .param("cursor", recCursor))
                .andExpect(status().is4xxClientError());

        // 7e. Negativo: status inválido -> 422 INVALID_RECONCILIATION_STATUS
        mockMvc.perform(get("/api/v1/reconciliations")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("status", "INVALID_STATUS"))
                .andExpect(status().isUnprocessableEntity());

        // 7f. Após undo, tx1 volta para UNMATCHED com activeReconciliationId == null
        mockMvc.perform(get("/api/v1/bank-transactions")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .param("bankAccountId", bankAccountId)
                        .param("status", "UNMATCHED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(tx1Id))
                .andExpect(jsonPath("$.items[0].activeReconciliationId").isEmpty());

        // 8. Isolamento Cross-Tenant RLS: Bruno (Tenant 2) não vê nada do Tenant 1
        mockMvc.perform(get("/api/v1/bank-statement-imports")
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_2)
                        .header("X-Clareza-Company-Id", COMPANY_2)
                        .header("X-Clareza-Branch-Id", BRANCH_2)
                        .param("bankAccountId", bankAccountId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));

        mockMvc.perform(get("/api/v1/reconciliations")
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_2)
                        .header("X-Clareza-Company-Id", COMPANY_2)
                        .header("X-Clareza-Branch-Id", BRANCH_2)
                        .param("bankAccountId", bankAccountId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));

        // 8a. Bruno tentando forjar headers do Tenant 1 -> rejeitado com 400 BadRequestContext
        mockMvc.perform(get("/api/v1/reconciliations")
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1))
                .andExpect(status().isBadRequest());
    }

    private String postJsonAndReadId(String path, String idempotencyKey, String body) throws Exception {
        MvcResult result = mockMvc.perform(post(path)
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .header("Idempotency-Key", idempotencyKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString()).get("id").asText();
    }

    private static java.util.Set<String> SetOf(String a, String b) {
        return java.util.Set.of(a, b);
    }

    private record ImportPayload(String bankAccountId, String format, String fileName, String content) {
    }
}
