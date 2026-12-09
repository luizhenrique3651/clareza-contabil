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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Bateria QA adversarial (HTTP MockMvc + PostgreSQL 16 + RLS) para CLZ-020 (Motor Contábil):
 * - Partidas dobradas estritas (desbalanceado, negativo/zero, conta sintética)
 * - Idempotência (replay true e payload divergente)
 * - Ciclo de períodos (bloqueio de fechamento com DRAFT, bloqueio de postagem em CLOSED,
 *   reabertura com reason < 10 -> 422, reabertura válida -> REOPENED)
 * - Estorno e bloqueio de duplo estorno
 * - Guarda requireCompanyScope() para usuário BRANCH-scoped (403)
 * - Isolamento cross-tenant RLS + paginação keyset e adulteração de cursor.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers(disabledWithoutDocker = true)
class AccountingEngineQaTest {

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
            .withDatabaseName("clareza_accounting_qa")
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
    @DisplayName("QA CLZ-020: Partidas dobradas, idempotência, períodos, estorno, BRANCH guard e RLS cross-tenant")
    void shouldEnforceDoubleEntryPeriodGuardsBranchScopeAndCrossTenantRls() throws Exception {
        String runId = UUID.randomUUID().toString().substring(0, 8).toUpperCase();

        // 1. Criar conta sintética e duas contas analíticas (ATIVO e PATRIMÔNIO)
        String syntheticCode = "QA." + runId + ".S";
        String syntheticId = postAndReadId(
                "/api/v1/accounting/accounts",
                "idem-qa-acc-syn-" + runId,
                """
                {
                  "code": "%s",
                  "name": "Ativo Circulante QA",
                  "accountType": "ASSET",
                  "normalSide": "DEBIT",
                  "isPosting": false
                }
                """.formatted(syntheticCode)
        );

        String debitAccId = postAndReadId(
                "/api/v1/accounting/accounts",
                "idem-qa-acc-deb-" + runId,
                """
                {
                  "parentId": "%s",
                  "code": "QA.%s.1",
                  "name": "Caixa QA",
                  "accountType": "ASSET",
                  "normalSide": "DEBIT",
                  "isPosting": true
                }
                """.formatted(syntheticId, runId)
        );

        String creditAccId = postAndReadId(
                "/api/v1/accounting/accounts",
                "idem-qa-acc-cred-" + runId,
                """
                {
                  "code": "QA.%s.2",
                  "name": "Capital Social QA",
                  "accountType": "EQUITY",
                  "normalSide": "CREDIT",
                  "isPosting": true
                }
                """.formatted(runId)
        );

        // 1a. Replay idempotente retorna 201 com Idempotency-Replayed: true; payload divergente retorna 409/422
        mockMvc.perform(post("/api/v1/accounting/accounts")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-acc-cred-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "code": "QA.%s.2",
                                  "name": "Capital Social QA",
                                  "accountType": "EQUITY",
                                  "normalSide": "CREDIT",
                                  "isPosting": true
                                }
                                """.formatted(runId)))
                .andExpect(status().isCreated())
                .andExpect(header().string("Idempotency-Replayed", "true"))
                .andExpect(jsonPath("$.id").value(creditAccId));

        mockMvc.perform(post("/api/v1/accounting/accounts")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-acc-cred-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "code": "QA.%s.9",
                                  "name": "Outro Nome",
                                  "accountType": "EQUITY",
                                  "normalSide": "CREDIT",
                                  "isPosting": true
                                }
                                """.formatted(runId)))
                .andExpect(status().is4xxClientError());

        // 2. Validações adversariais de Partidas Dobradas -> 422
        // 2a. Débito != Crédito
        mockMvc.perform(post("/api/v1/accounting/entries")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-unbal-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "entryDate": "2026-06-15",
                                  "description": "Desbalanceado",
                                  "postImmediately": false,
                                  "lines": [
                                    { "accountId": "%s", "debit": "100.0000", "credit": "0.0000" },
                                    { "accountId": "%s", "debit": "0.0000", "credit": "90.0000" }
                                  ]
                                }
                                """.formatted(debitAccId, creditAccId)))
                .andExpect(status().isUnprocessableEntity());

        // 2b. Valor negativo
        mockMvc.perform(post("/api/v1/accounting/entries")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-neg-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "entryDate": "2026-06-15",
                                  "description": "Negativo",
                                  "postImmediately": false,
                                  "lines": [
                                    { "accountId": "%s", "debit": "-100.0000", "credit": "0.0000" },
                                    { "accountId": "%s", "debit": "0.0000", "credit": "-100.0000" }
                                  ]
                                }
                                """.formatted(debitAccId, creditAccId)))
                .andExpect(status().isUnprocessableEntity());

        // 2c. Conta sintética (isPosting=false) -> 422
        mockMvc.perform(post("/api/v1/accounting/entries")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-syn-line-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "entryDate": "2026-06-15",
                                  "description": "Conta sintética",
                                  "postImmediately": false,
                                  "lines": [
                                    { "accountId": "%s", "debit": "100.0000", "credit": "0.0000" },
                                    { "accountId": "%s", "debit": "0.0000", "credit": "100.0000" }
                                  ]
                                }
                                """.formatted(syntheticId, creditAccId)))
                .andExpect(status().isUnprocessableEntity());

        // 3. Criar rascunho em 2026-06 e tentar fechar 2026/06 -> deve falhar (409 HAS_DRAFTS)
        String draftEntryId = postAndReadId(
                "/api/v1/accounting/entries",
                "idem-qa-draft-" + runId,
                """
                {
                  "entryDate": "2026-06-15",
                  "description": "Rascunho Junho QA",
                  "postImmediately": false,
                  "lines": [
                    { "accountId": "%s", "debit": "250.0000", "credit": "0.0000" },
                    { "accountId": "%s", "debit": "0.0000", "credit": "250.0000" }
                  ]
                }
                """.formatted(debitAccId, creditAccId)
        );

        mockMvc.perform(post("/api/v1/accounting/periods/2026/6/close")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-close-fail-" + runId))
                .andExpect(status().isConflict());

        // 4. Postar o rascunho -> fechar 2026/06 -> tentar postar novo em 2026/06 (409)
        mockMvc.perform(post("/api/v1/accounting/entries/" + draftEntryId + "/post")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-post-" + runId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("POSTED"));

        mockMvc.perform(post("/api/v1/accounting/periods/2026/6/close")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-close-ok-" + runId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CLOSED"));

        mockMvc.perform(post("/api/v1/accounting/entries")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-closed-post-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "entryDate": "2026-06-20",
                                  "description": "Tentativa em período fechado",
                                  "postImmediately": true,
                                  "lines": [
                                    { "accountId": "%s", "debit": "50.0000", "credit": "0.0000" },
                                    { "accountId": "%s", "debit": "0.0000", "credit": "50.0000" }
                                  ]
                                }
                                """.formatted(debitAccId, creditAccId)))
                .andExpect(status().isConflict());

        // 5. Reabrir 2026/06: motivo curto (< 10 chars) -> 422; motivo válido -> 200 REOPENED
        mockMvc.perform(post("/api/v1/accounting/periods/2026/6/reopen")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-reopen-short-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "reason": "curto" }
                                """))
                .andExpect(status().isUnprocessableEntity());

        mockMvc.perform(post("/api/v1/accounting/periods/2026/6/reopen")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-reopen-ok-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "reason": "Reabertura obrigatória para estorno QA" }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REOPENED"));

        // 6. Estornar lançamento postado + bloquear duplo estorno (409)
        mockMvc.perform(post("/api/v1/accounting/entries/" + draftEntryId + "/reverse")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-rev1-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "reason": "Estorno QA de lançamento postado", "reversalDate": "2026-06-16" }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.reversesEntryId").value(draftEntryId));

        mockMvc.perform(post("/api/v1/accounting/entries/" + draftEntryId + "/reverse")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("Idempotency-Key", "idem-qa-rev2-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "reason": "Tentativa de duplo estorno QA" }
                                """))
                .andExpect(status().isConflict());

        // 7. Paginação keyset em /accounting/accounts (limit=1) + cursor fora de escopo -> 4xx
        MvcResult accPage1Res = mockMvc.perform(get("/api/v1/accounting/accounts")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.pageInfo.hasNextPage").value(true))
                .andReturn();
        JsonNode accPage1 = objectMapper.readTree(accPage1Res.getResponse().getContentAsString());
        String accCursor = accPage1.get("pageInfo").get("nextCursor").asText();
        assertNotNull(accCursor);

        MvcResult accPage2Res = mockMvc.perform(get("/api/v1/accounting/accounts")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("cursor", accCursor)
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andReturn();
        assertNotEquals(
                accPage1.get("items").get(0).get("id").asText(),
                objectMapper.readTree(accPage2Res.getResponse().getContentAsString()).get("items").get(0).get("id").asText()
        );

        mockMvc.perform(get("/api/v1/accounting/accounts")
                        .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .param("accountType", "ASSET")
                        .param("cursor", accCursor))
                .andExpect(status().is4xxClientError());

        // 8. Guarda requireCompanyScope(): usuário BRANCH-scoped (Diego) recebe 403 em mutações de empresa
        mockMvc.perform(post("/api/v1/accounting/accounts")
                        .header("X-Clareza-Verified-User-Email", DIEGO_BRANCH_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .header("Idempotency-Key", "idem-qa-branch-acc-" + runId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "code": "QA.%s.BR",
                                  "name": "Conta Filial Proibida",
                                  "accountType": "ASSET",
                                  "normalSide": "DEBIT",
                                  "isPosting": true
                                }
                                """.formatted(runId)))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/accounting/periods/2026/6/close")
                        .header("X-Clareza-Verified-User-Email", DIEGO_BRANCH_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1)
                        .header("X-Clareza-Branch-Id", BRANCH_1)
                        .header("Idempotency-Key", "idem-qa-branch-close-" + runId))
                .andExpect(status().isForbidden());

        // 9. Isolamento Cross-Tenant RLS: Bruno (Tenant 2) não vê contas, lançamentos nem períodos do Tenant 1
        mockMvc.perform(get("/api/v1/accounting/accounts")
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_2)
                        .header("X-Clareza-Company-Id", COMPANY_2)
                        .header("X-Clareza-Branch-Id", BRANCH_2))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));

        mockMvc.perform(get("/api/v1/accounting/entries")
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_2)
                        .header("X-Clareza-Company-Id", COMPANY_2)
                        .header("X-Clareza-Branch-Id", BRANCH_2))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value("90000000-0000-4000-8000-000000000101"));

        // Bruno tentando acessar diretamente um lançamento do Tenant 1 -> 404 Not Found via RLS
        mockMvc.perform(get("/api/v1/accounting/entries/" + draftEntryId)
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_2)
                        .header("X-Clareza-Company-Id", COMPANY_2)
                        .header("X-Clareza-Branch-Id", BRANCH_2))
                .andExpect(status().isNotFound());

        mockMvc.perform(get("/api/v1/accounting/periods")
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_2)
                        .header("X-Clareza-Company-Id", COMPANY_2)
                        .header("X-Clareza-Branch-Id", BRANCH_2))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));

        // Bruno forjando headers do Tenant 1 -> 400 BadRequestContext
        mockMvc.perform(get("/api/v1/accounting/accounts")
                        .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL)
                        .header("X-Clareza-Tenant-Id", TENANT_1)
                        .header("X-Clareza-Company-Id", COMPANY_1))
                .andExpect(status().isBadRequest());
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
