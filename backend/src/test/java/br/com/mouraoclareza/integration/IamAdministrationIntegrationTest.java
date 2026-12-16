package br.com.mouraoclareza.integration;

import br.com.mouraoclareza.iam.security.ClarezaAuthenticationFilter;
import br.com.mouraoclareza.shared.observability.ClarezaJsonLogLayout;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Bateria completa de integração EPIC-09 (CLZ-026 + CLZ-027 / ADR-009):
 * V13 RLS + triggers anti-lockout + auth_identities sync + anti-escalonamento + sessões + Zero-PII.
 */
@SpringBootTest(properties = {
        "clareza.security.allow-test-email-header=true",
        "clareza.security.rate-limit.enabled=false"
})
@AutoConfigureMockMvc
@Testcontainers(disabledWithoutDocker = true)
class IamAdministrationIntegrationTest {

    private static final String ANA_EMAIL = "ana.horizonte@example.invalid";
    private static final String BRUNO_EMAIL = "bruno.atlantico@example.invalid";
    private static final String DIEGO_EMAIL = "diego.unidade@example.invalid";
    private static final UUID COMPANY_HORIZONTE_1 = UUID.fromString("20000000-0000-4000-8000-000000000001");
    private static final UUID COMPANY_HORIZONTE_3 = UUID.fromString("20000000-0000-4000-8000-000000000003");
    private static final UUID ROLE_OWNER = UUID.fromString("50000000-0000-4000-8000-000000000001");
    private static final UUID ROLE_VIEWER = UUID.fromString("50000000-0000-4000-8000-000000000004");

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("clareza_iam_test")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private ObjectMapper objectMapper;

    @Test
    @DisplayName("CLZ-026 + CLZ-027: Empresas, Filiais, Papéis, Usuários, Memberships, Anti-Escalonamento, Anti-Lockout concorrente, Senhas, Sessões e Zero-PII")
    void fullIamAdministrationAndSessionLifecycleGate() throws Exception {
        Logger rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> listAppender = new ListAppender<>();
        listAppender.start();
        rootLogger.addAppender(listAppender);
        ClarezaJsonLogLayout jsonLayout = new ClarezaJsonLogLayout();
        jsonLayout.start();

        String newUserPass = "Clareza#Admin2026";
        String changedPass = "Clareza#NovaSenha2027";
        try {
            ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
                    new ClassPathResource("db/seed/seed.sql"),
                    new ClassPathResource("db/seed/phase-zero-seed.sql")
            );
            populator.execute(dataSource);

            // Promove Ana para escopo TENANT nesta suíte de administração IAM
            new TransactionTemplate(transactionManager).executeWithoutResult(status ->
                    jdbcTemplate.update(
                            "UPDATE memberships SET scope = 'TENANT'::membership_scope, company_id = NULL WHERE id = '70000000-0000-4000-8000-000000000001'"
                    )
            );

            // 1. CLZ-026: Empresas (timezone inválido->422, criação->201, duplicidade->409, arquivar última ativa->409, BRANCH->403)
            mockMvc.perform(post("/api/v1/iam/companies")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-comp-bad-tz-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"legalName":"Empresa Fuso Ruim Ltda","taxId":"11.111.111/0001-11","timezone":"Mars/Phobos"}
                                    """))
                    .andExpect(status().isUnprocessableEntity());

            MvcResult compCreateRes = mockMvc.perform(post("/api/v1/iam/companies")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-comp-create-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"legalName":"Nova Empresa Manaus S.A.","tradeName":"Nova Manaus","taxId":"22.222.222/0001-22","timezone":"America/Manaus"}
                                    """))
                    .andExpect(status().isCreated())
                    .andExpect(header().string("Idempotency-Replayed", "false"))
                    .andExpect(jsonPath("$.status").value("ACTIVE"))
                    .andReturn();
            UUID newCompanyId = UUID.fromString(objectMapper.readTree(compCreateRes.getResponse().getContentAsString()).get("id").asText());

            // Replay idempotente
            mockMvc.perform(post("/api/v1/iam/companies")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-comp-create-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"legalName":"Nova Empresa Manaus S.A.","tradeName":"Nova Manaus","taxId":"22.222.222/0001-22","timezone":"America/Manaus"}
                                    """))
                    .andExpect(status().isCreated())
                    .andExpect(header().string("Idempotency-Replayed", "true"));

            // Duplicidade taxId -> 409
            mockMvc.perform(post("/api/v1/iam/companies")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-comp-dup-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"legalName":"Outra Empresa","taxId":"22.222.222/0001-22"}
                                    """))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("COMPANY_TAX_ID_CONFLICT"));

            // Arquivar empresas até sobrar apenas 1 ativa -> última protegida 409 LAST_ACTIVE_COMPANY_PROTECTED
            mockMvc.perform(patch("/api/v1/iam/companies/" + newCompanyId)
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-comp-arch-new")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"status":"ARCHIVED"}
                                    """))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ARCHIVED"));

            mockMvc.perform(patch("/api/v1/iam/companies/" + COMPANY_HORIZONTE_3)
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-comp-arch-h3")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"status":"INACTIVE"}
                                    """))
                    .andExpect(status().isOk());

            mockMvc.perform(patch("/api/v1/iam/companies/" + COMPANY_HORIZONTE_1)
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-comp-arch-last")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"status":"ARCHIVED"}
                                    """))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("LAST_ACTIVE_COMPANY_PROTECTED"));

            // Restaurar empresa arquivada limpa deleted_at
            mockMvc.perform(patch("/api/v1/iam/companies/" + newCompanyId)
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-comp-restore-new")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"status":"ACTIVE"}
                                    """))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("ACTIVE"));

            // BRANCH user bloqueado em /iam/* -> 403
            mockMvc.perform(get("/api/v1/iam/roles")
                            .header("X-Clareza-Verified-User-Email", DIEGO_EMAIL))
                    .andExpect(status().isForbidden());

            // Filiais & Papéis
            MvcResult branchRes = mockMvc.perform(post("/api/v1/iam/branches")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-branch-create-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(String.format("""
                                    {"companyId":"%s","code":"FILIAL-NORTE","name":"Filial Norte"}
                                    """, COMPANY_HORIZONTE_1)))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.code").value("FILIAL-NORTE"))
                    .andReturn();
            UUID newBranchId = UUID.fromString(objectMapper.readTree(branchRes.getResponse().getContentAsString()).get("id").asText());

            mockMvc.perform(get("/api/v1/iam/roles")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[0].effectivePermissions").isArray());

            // 2. CLZ-027: Criação de usuário + sync auth_identities + login real + lastLoginAt + /api/v1/me
            String createUserJson = String.format("""
                    {
                      "email":"novo.admin@example.invalid",
                      "displayName":"Novo Admin Segundo",
                      "password":"%s",
                      "initialMembership":{"roleId":"%s","scope":"TENANT"}
                    }
                    """, newUserPass, ROLE_OWNER);
            MvcResult userCreateRes = mockMvc.perform(post("/api/v1/iam/users")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "iam-user-create-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(createUserJson))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.email").value("novo.admin@example.invalid"))
                    .andExpect(jsonPath("$.passwordHash").doesNotExist())
                    .andReturn();
            UUID secondAdminId = UUID.fromString(objectMapper.readTree(userCreateRes.getResponse().getContentAsString()).get("id").asText());

            // Cria 2 sessões reais para o novo admin (login 1 e login 2)
            Cookie adminCookie1 = loginAndGetCookie("novo.admin@example.invalid", newUserPass);
            Cookie adminCookie2 = loginAndGetCookie("novo.admin@example.invalid", newUserPass);

            mockMvc.perform(get("/api/v1/me").cookie(adminCookie1))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.user.email").value("novo.admin@example.invalid"));

            // Verifica lastLoginAt preenchido em GET /iam/users
            mockMvc.perform(get("/api/v1/iam/users")
                            .param("search", "novo.admin")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[0].lastLoginAt").isNotEmpty());

            // 3. Troca própria de senha (/me/password) com replay idempotente mantendo sessão atual e revogando a outra
            MvcResult passChangeRes = mockMvc.perform(post("/api/v1/me/password")
                            .cookie(adminCookie1)
                            .header("Idempotency-Key", "me-pass-change-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(String.format("""
                                    {"currentPassword":"%s","newPassword":"%s"}
                                    """, newUserPass, changedPass)))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Idempotency-Replayed", "false"))
                    .andExpect(jsonPath("$.changed").value(true))
                    .andExpect(jsonPath("$.revokedSessionsCount").value(1))
                    .andReturn();
            assertFalse(passChangeRes.getResponse().getContentAsString().contains(changedPass));

            // Replay idempotente DEPOIS da senha já alterada -> deve retornar 200 (Idempotency-Replayed: true)
            mockMvc.perform(post("/api/v1/me/password")
                            .cookie(adminCookie1)
                            .header("Idempotency-Key", "me-pass-change-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(String.format("""
                                    {"currentPassword":"%s","newPassword":"%s"}
                                    """, newUserPass, changedPass)))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Idempotency-Replayed", "true"));

            // Sessão 1 (atual) continua válida; Sessão 2 foi revogada -> 401
            mockMvc.perform(get("/api/v1/me").cookie(adminCookie1))
                    .andExpect(status().isOk());
            mockMvc.perform(get("/api/v1/me").cookie(adminCookie2))
                    .andExpect(status().isUnauthorized());

            // 4. Usuário BRANCH com 2+ filiais acessa /me/password e /me/sessions sem X-Clareza-Branch-Id
            String diegoPass = "Diego#Senha2026Ok";
            String diegoNewPass = "Diego#Nova2027Ok";
            new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
                jdbcTemplate.update(
                        "UPDATE users SET password_hash = ? WHERE id = '40000000-0000-4000-8000-000000000004'",
                        new BCryptPasswordEncoder().encode(diegoPass)
                );
                jdbcTemplate.update(
                        """
                        INSERT INTO memberships (id, tenant_id, user_id, role_id, scope, company_id, branch_id, is_active)
                        VALUES (
                            '70000000-0000-4000-8000-000000000099',
                            '10000000-0000-4000-8000-000000000001',
                            '40000000-0000-4000-8000-000000000004',
                            '50000000-0000-4000-8000-000000000004',
                            'BRANCH',
                            '20000000-0000-4000-8000-000000000001',
                            '30000000-0000-4000-8000-000000000003',
                            true
                        ) ON CONFLICT DO NOTHING
                        """
                );
            });
            Cookie diegoCookie = loginAndGetCookie(DIEGO_EMAIL, diegoPass);

            MvcResult diegoSessions = mockMvc.perform(get("/api/v1/me/sessions").cookie(diegoCookie))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[0].isCurrent").value(true))
                    .andReturn();
            UUID diegoSessionId = UUID.fromString(objectMapper.readTree(diegoSessions.getResponse().getContentAsString())
                    .get("items").get(0).get("id").asText());

            mockMvc.perform(post("/api/v1/me/password")
                            .cookie(diegoCookie)
                            .header("Idempotency-Key", "diego-pass-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(String.format("""
                                    {"currentPassword":"%s","newPassword":"%s"}
                                    """, diegoPass, diegoNewPass)))
                    .andExpect(status().isOk());

            // Revogar própria sessão limpa cookie (Max-Age=0) e retorna wasCurrentSession=true
            mockMvc.perform(post("/api/v1/me/sessions/" + diegoSessionId + "/revoke")
                            .cookie(diegoCookie)
                            .header("Idempotency-Key", "diego-revoke-self"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.wasCurrentSession").value(true))
                    .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("Max-Age=0")));

            // 5. Anti-escalonamento e isolamento de operador COMPANY
            UUID companyAdminId = UUID.randomUUID();
            UUID roleCompanyAdminId = UUID.randomUUID();
            new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
                jdbcTemplate.update(
                        "INSERT INTO roles (id, tenant_id, code, name, is_system) VALUES (?, '10000000-0000-4000-8000-000000000001', 'comp_user_mgr', 'Admin Empresa', false)",
                        roleCompanyAdminId
                );
                jdbcTemplate.update(
                        "INSERT INTO role_permissions (tenant_id, role_id, permission_id) VALUES ('10000000-0000-4000-8000-000000000001', ?, '60000000-0000-4000-8000-000000000009')",
                        roleCompanyAdminId
                );
                jdbcTemplate.update(
                        "INSERT INTO users (id, tenant_id, email, display_name, password_hash, explanation_level, locale, is_active) VALUES (?, '10000000-0000-4000-8000-000000000001', 'comp.admin@example.invalid', 'Admin Empresa A', ?, 'ESSENTIAL', 'pt-BR', true)",
                        companyAdminId, new BCryptPasswordEncoder().encode("CompAdmin#2026")
                );
                jdbcTemplate.update(
                        "INSERT INTO memberships (id, tenant_id, user_id, role_id, scope, company_id, branch_id, is_active) VALUES (?, '10000000-0000-4000-8000-000000000001', ?, ?, 'COMPANY', ?, NULL, true)",
                        UUID.randomUUID(), companyAdminId, roleCompanyAdminId, COMPANY_HORIZONTE_1
                );
            });

            // Operador COMPANY tentando escalar para TENANT -> 403 PRIVILEGE_ESCALATION_FORBIDDEN
            mockMvc.perform(post("/api/v1/iam/memberships")
                            .header("X-Clareza-Verified-User-Email", "comp.admin@example.invalid")
                            .header("Idempotency-Key", "comp-escalate-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(String.format("""
                                    {"userId":"%s","roleId":"%s","scope":"TENANT"}
                                    """, companyAdminId, ROLE_VIEWER)))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("PRIVILEGE_ESCALATION_FORBIDDEN"));

            // Operador COMPANY tentando vincular usuário fora de sua empresa (tenant B Bruno) -> 404 USER_NOT_FOUND
            UUID brunoUserId = UUID.fromString("40000000-0000-4000-8000-000000000002");
            mockMvc.perform(post("/api/v1/iam/memberships")
                            .header("X-Clareza-Verified-User-Email", "comp.admin@example.invalid")
                            .header("Idempotency-Key", "comp-cross-user-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(String.format("""
                                    {"userId":"%s","roleId":"%s","scope":"BRANCH","companyId":"%s","branchId":"%s"}
                                    """, brunoUserId, ROLE_VIEWER, COMPANY_HORIZONTE_1, newBranchId)))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("USER_NOT_FOUND"));

            // 6. Autodesativação -> 409 SELF_DEACTIVATION_FORBIDDEN & Reset de senha administrativo revoga sessões
            mockMvc.perform(patch("/api/v1/iam/users/" + secondAdminId)
                            .cookie(adminCookie1)
                            .header("Idempotency-Key", "self-deactivate-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"isActive":false}
                                    """))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("SELF_DEACTIVATION_FORBIDDEN"));

            mockMvc.perform(post("/api/v1/iam/users/" + secondAdminId + "/reset-password")
                            .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                            .header("Idempotency-Key", "admin-reset-01")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"newPassword":"Reset#Seguro2028"}
                                    """))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.changed").value(true))
                    .andExpect(jsonPath("$.revokedSessionsCount").value(1));

            // Sessão 1 do segundo admin foi revogada pelo reset administrativo -> 401
            mockMvc.perform(get("/api/v1/me").cookie(adminCookie1))
                    .andExpect(status().isUnauthorized());

            // 7. Corrida concorrente anti-lockout: desativa Tiago para deixar apenas Ana e SecondAdmin como admins TENANT ativos -> 1 sucesso, 1x 409 LAST_ADMIN_PROTECTED
            new TransactionTemplate(transactionManager).executeWithoutResult(status ->
                    jdbcTemplate.update("UPDATE memberships SET is_active = false WHERE id = '70000000-0000-4000-8000-000000000008'")
            );
            UUID anaId = UUID.fromString("40000000-0000-4000-8000-000000000001");
            Cookie secondAdminFreshCookie = loginAndGetCookie("novo.admin@example.invalid", "Reset#Seguro2028");

            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch start = new CountDownLatch(1);
            List<Integer> statuses = new ArrayList<>();
            try (ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor()) {
                Future<Integer> f1 = pool.submit(() -> {
                    ready.countDown();
                    start.await();
                    return mockMvc.perform(patch("/api/v1/iam/users/" + secondAdminId)
                                    .header("X-Clareza-Verified-User-Email", ANA_EMAIL)
                                    .header("Idempotency-Key", "race-deact-1")
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("""
                                            {"isActive":false}
                                            """))
                            .andReturn()
                            .getResponse()
                            .getStatus();
                });
                Future<Integer> f2 = pool.submit(() -> {
                    ready.countDown();
                    start.await();
                    return mockMvc.perform(patch("/api/v1/iam/users/" + anaId)
                                    .cookie(secondAdminFreshCookie)
                                    .header("Idempotency-Key", "race-deact-2")
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("""
                                            {"isActive":false}
                                            """))
                            .andReturn()
                            .getResponse()
                            .getStatus();
                });
                ready.await();
                start.countDown();
                statuses.add(f1.get());
                statuses.add(f2.get());
            }
            assertEquals(1, statuses.stream().filter(s -> s == 200).count(), "Exatamente 1 desativação deve vencer: " + statuses);
            assertEquals(1, statuses.stream().filter(s -> s == 409).count(), "A outra deve ser bloqueada por LAST_ADMIN_PROTECTED: " + statuses);

            // 8. Isolamento cross-tenant: Bruno (tenant B) não vê empresas/usuários do tenant A
            MvcResult brunoCompanies = mockMvc.perform(get("/api/v1/iam/companies")
                            .header("X-Clareza-Verified-User-Email", BRUNO_EMAIL))
                    .andExpect(status().isOk())
                    .andReturn();
            JsonNode brunoCompaniesJson = objectMapper.readTree(brunoCompanies.getResponse().getContentAsString());
            assertTrue(brunoCompaniesJson.get("items").size() >= 1);
            for (JsonNode item : brunoCompaniesJson.get("items")) {
                assertFalse(COMPANY_HORIZONTE_1.toString().equals(item.get("id").asText()));
            }

            // 9. Zero-PII em logs estruturados
            for (ILoggingEvent event : listAppender.list) {
                String json = jsonLayout.doLayout(event);
                assertFalse(json.contains(newUserPass));
                assertFalse(json.contains(changedPass));
                assertFalse(json.contains("Reset#Seguro2028"));
                assertFalse(json.contains(diegoPass));
            }
        } finally {
            rootLogger.detachAppender(listAppender);
            listAppender.stop();
        }
    }

    private Cookie loginAndGetCookie(String email, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(String.format("""
                                {"email":"%s","password":"%s"}
                                """, email, password)))
                .andExpect(status().isOk())
                .andReturn();
        String setCookie = res.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(setCookie);
        for (String part : setCookie.split(";")) {
            String trimmed = part.trim();
            if (trimmed.startsWith(ClarezaAuthenticationFilter.SESSION_COOKIE_NAME + "=")) {
                return new Cookie(
                        ClarezaAuthenticationFilter.SESSION_COOKIE_NAME,
                        trimmed.substring((ClarezaAuthenticationFilter.SESSION_COOKIE_NAME + "=").length())
                );
            }
        }
        throw new AssertionError("Cookie clareza_session ausente no login");
    }
}
