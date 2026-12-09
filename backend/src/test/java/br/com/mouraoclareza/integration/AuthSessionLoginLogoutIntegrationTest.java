package br.com.mouraoclareza.integration;

import br.com.mouraoclareza.iam.security.ClarezaAuthenticationFilter;
import br.com.mouraoclareza.shared.observability.ClarezaJsonLogLayout;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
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

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Teste de integração do fluxo real de login/logout sobre user_sessions (V8/V9/V12)
 * com allow-test-email-header=false (autenticação exclusivamente por sessão HttpOnly).
 */
@SpringBootTest(properties = {
        "clareza.security.allow-test-email-header=false",
        "clareza.security.allow-header-identity-fallback=false",
        "clareza.security.rate-limit.enabled=false"
})
@AutoConfigureMockMvc
@Testcontainers(disabledWithoutDocker = true)
class AuthSessionLoginLogoutIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("clareza_auth_test")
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

    @Test
    @DisplayName("Fluxo real de login/logout: BCrypt, cookie HttpOnly, /api/v1/me, placeholder Argon2id->401, validação 422, BRANCH multi-unidade logout->204, Zero-PII em logs e audit_logs")
    void loginSessionCookieMeAndLogoutRevocationFlow() throws Exception {
        Logger rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> listAppender = new ListAppender<>();
        listAppender.start();
        rootLogger.addAppender(listAppender);

        ClarezaJsonLogLayout jsonLayout = new ClarezaJsonLogLayout();
        jsonLayout.start();

        String rawPassword = "Clareza#SenhaForte2026";
        String rawToken = null;
        try {
        ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
                new ClassPathResource("db/seed/seed.sql"),
                new ClassPathResource("db/seed/phase-zero-seed.sql")
        );
        populator.execute(dataSource);

        // 1. Usuário com placeholder Argon2id do seed.sql -> 401 INVALID_CREDENTIALS (sem 500)
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"ana.horizonte@example.invalid","password":"QualquerSenha123!"}
                                """))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"))
                .andExpect(jsonPath("$.detail").value("E-mail ou senha inválidos."));

        // 2. Validação 422 para e-mail inválido e senha vazia
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"invalido","password":""}
                                """))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));

        // 3. Atualiza senha da usuária seedada para BCrypt real (hikari.auto-commit=false exige transação explícita)
        String bcryptHash = new BCryptPasswordEncoder().encode(rawPassword);
        Integer updatedRows = new TransactionTemplate(transactionManager).execute(status ->
                jdbcTemplate.update(
                        "UPDATE users SET password_hash = ? WHERE email = 'ana.horizonte@example.invalid'",
                        bcryptHash
                )
        );
        assertEquals(1, updatedRows);

        // 4. Senha errada -> 401 INVALID_CREDENTIALS
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"ana.horizonte@example.invalid","password":"SenhaErrada999"}
                                """))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));

        // 5. Usuário inexistente -> 401 INVALID_CREDENTIALS
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"nao.existe@example.invalid","password":"Clareza#SenhaForte2026"}
                                """))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));

        // 6. Login válido mesmo enviando cookie inválido/expirado no request -> 200 OK + Set-Cookie HttpOnly
        MvcResult loginResult = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(new Cookie(ClarezaAuthenticationFilter.SESSION_COOKIE_NAME, "token-invalido-expirado"))
                        .header("User-Agent", "ClarezaTestAgent/1.0")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"  ANA.HORIZONTE@example.invalid  ","password":"Clareza#SenhaForte2026"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.authenticated").value(true))
                .andExpect(jsonPath("$.expiresAt").isNotEmpty())
                .andExpect(jsonPath("$.user.email").value("ana.horizonte@example.invalid"))
                .andExpect(jsonPath("$.user.name").value("Ana Souza (Demo)"))
                .andExpect(jsonPath("$.rawToken").doesNotExist())
                .andExpect(jsonPath("$.token").doesNotExist())
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("clareza_session=")))
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("HttpOnly")))
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("SameSite=Lax")))
                .andReturn();

        String setCookieHeader = loginResult.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(setCookieHeader);
        rawToken = extractCookieValue(setCookieHeader, ClarezaAuthenticationFilter.SESSION_COOKIE_NAME);
        assertNotNull(rawToken);
        assertTrue(rawToken.length() >= 40);

        Cookie sessionCookie = new Cookie(ClarezaAuthenticationFilter.SESSION_COOKIE_NAME, rawToken);

        // 7. GET /api/v1/me autenticado via cookie clareza_session -> 200 OK
        mockMvc.perform(get("/api/v1/me").cookie(sessionCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.email").value("ana.horizonte@example.invalid"));

        // 8. POST /api/v1/auth/logout revoga sessão -> 204 No Content + Max-Age=0
        mockMvc.perform(post("/api/v1/auth/logout").cookie(sessionCookie))
                .andExpect(status().isNoContent())
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("Max-Age=0")))
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("HttpOnly")));

        // 9. Após logout, mesmo cookie em /api/v1/me retorna 401 AUTHENTICATION_REQUIRED
        mockMvc.perform(get("/api/v1/me").cookie(sessionCookie))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));

        // 10. Auditoria AUTH_LOGIN e AUTH_LOGOUT gravadas e sessão marcada como revogada
        String tokenHash = ClarezaAuthenticationFilter.sha256Hex(rawToken);
        Integer revokedCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM user_sessions WHERE token_hash = ? AND revoked_at IS NOT NULL",
                Integer.class,
                tokenHash
        );
        assertEquals(1, revokedCount);

        Integer loginAuditCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE action = 'AUTH_LOGIN' AND entity_type = 'user_session'",
                Integer.class
        );
        Integer logoutAuditCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE action = 'AUTH_LOGOUT' AND entity_type = 'user_session'",
                Integer.class
        );
        assertEquals(1, loginAuditCount);
        assertEquals(1, logoutAuditCount);

        // 11. Usuário BRANCH com 2+ unidades deve conseguir fazer logout (204 + revoked_at) sem enviar X-Clareza-Branch-Id
        String diegoHash = new BCryptPasswordEncoder().encode(rawPassword);
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbcTemplate.update(
                    "UPDATE users SET password_hash = ? WHERE id = '40000000-0000-4000-8000-000000000004'",
                    diegoHash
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

        MvcResult diegoLogin = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"diego.unidade@example.invalid","password":"Clareza#SenhaForte2026"}
                                """))
                .andExpect(status().isOk())
                .andReturn();
        String diegoSetCookie = diegoLogin.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(diegoSetCookie);
        String diegoToken = extractCookieValue(diegoSetCookie, ClarezaAuthenticationFilter.SESSION_COOKIE_NAME);
        assertNotNull(diegoToken);
        Cookie diegoCookie = new Cookie(ClarezaAuthenticationFilter.SESSION_COOKIE_NAME, diegoToken);

        mockMvc.perform(post("/api/v1/auth/logout").cookie(diegoCookie))
                .andExpect(status().isNoContent())
                .andExpect(header().string(HttpHeaders.SET_COOKIE, containsString("Max-Age=0")));

        String diegoTokenHash = ClarezaAuthenticationFilter.sha256Hex(diegoToken);
        Integer diegoRevokedCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM user_sessions WHERE token_hash = ? AND revoked_at IS NOT NULL",
                Integer.class,
                diegoTokenHash
        );
        assertEquals(1, diegoRevokedCount);

        mockMvc.perform(get("/api/v1/me").cookie(diegoCookie))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));

        // 12. Zero-PII em logs JSON: senha, token bruto e e-mails não podem vazar nos logs
        for (ILoggingEvent event : listAppender.list) {
            String json = jsonLayout.doLayout(event);
            assertTrue(!json.contains(rawPassword), "Senha não pode vazar em logs JSON");
            assertTrue(!json.contains(rawToken), "Token bruto não pode vazar em logs JSON");
            assertTrue(!json.contains(diegoToken), "Token bruto de Diego não pode vazar em logs JSON");
            assertTrue(!json.contains("ana.horizonte@example.invalid"), "E-mail não pode vazar em logs JSON");
            assertTrue(!json.contains("diego.unidade@example.invalid"), "E-mail não pode vazar em logs JSON");
        }
        } finally {
            rootLogger.detachAppender(listAppender);
            listAppender.stop();
        }
    }

    private static String extractCookieValue(String setCookieHeader, String name) {
        String prefix = name + "=";
        for (String part : setCookieHeader.split(";")) {
            String trimmed = part.trim();
            if (trimmed.startsWith(prefix)) {
                return trimmed.substring(prefix.length());
            }
        }
        return null;
    }
}
