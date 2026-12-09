package br.com.mouraoclareza.integration;

import br.com.mouraoclareza.accounting.application.AccountingService;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingAccountView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.AccountingPeriodView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CloseAccountingPeriodRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateAccountingAccountRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryLineRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.CreateJournalEntryRequest;
import br.com.mouraoclareza.accounting.domain.AccountingModels.JournalEntryDetailView;
import br.com.mouraoclareza.accounting.domain.AccountingModels.ReverseJournalEntryRequest;
import br.com.mouraoclareza.financial.application.FinancialCatalogService;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CreatePartyRequest;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.PartyView;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService.ContextSelection;
import br.com.mouraoclareza.iam.domain.AccessRow;
import br.com.mouraoclareza.iam.domain.IdentitySummary;
import br.com.mouraoclareza.shared.exception.ResourceConflictException;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.IdempotentResult;
import br.com.mouraoclareza.shared.observability.ClarezaJsonLogLayout;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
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
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Bateria final de hardening HTTP, observabilidade sem PII, Actuator seguro, CORS,
 * Rate Limit em 2 estágios, isolamento sob pool restrito e concorrência (CLZ-023 & CLZ-024 / ADR-008 §3.5).
 */
@SpringBootTest(properties = {
        "spring.datasource.hikari.maximum-pool-size=2",
        "clareza.security.allow-test-email-header=true",
        "clareza.security.headers.hsts-enabled=true",
        "clareza.security.rate-limit.enabled=true",
        "clareza.security.rate-limit.pre-auth-per-minute=15",
        "clareza.security.rate-limit.pre-auth-burst=15",
        "clareza.security.rate-limit.read-per-minute=5",
        "clareza.security.rate-limit.read-burst=5"
})
@AutoConfigureMockMvc
@AutoConfigureObservability
@Testcontainers(disabledWithoutDocker = true)
class SecurityAndMultiTenantHardeningIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("clareza_hardening_test")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void registerDataSourceProperties(DynamicPropertyRegistry registry) {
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
    private IdentityAccessDirectoryService identityAccessDirectoryService;

    @Autowired
    private FinancialCatalogService catalogService;

    @Autowired
    private AccountingService accountingService;

    @Autowired
    private MeterRegistry meterRegistry;

    @Test
    @DisplayName("Deve aplicar headers, CORS, probes seguros, 403 sem audit.read, Rate Limit 2 estágios, pool=2 RLS, Zero-PII e concorrência")
    void shouldEnforceAllSecurityAndConcurrencyGates() throws Exception {
        ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
                new ClassPathResource("db/seed/seed.sql"),
                new ClassPathResource("db/seed/phase-zero-seed.sql")
        );
        populator.execute(dataSource);

        UUID tenantId = UUID.fromString("10000000-0000-4000-8000-000000000001");
        UUID companyId = UUID.fromString("20000000-0000-4000-8000-000000000001");
        UUID branchId = UUID.fromString("30000000-0000-4000-8000-000000000001");

        // Usa carla.leitura@example.invalid (seed sem audit.view) para validar 403 em /actuator/metrics e /actuator/prometheus

        // 1. Probes públicos exatos sem vazar detalhes; subpath arbitrário -> 401
        mockMvc.perform(get("/actuator/health/liveness"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components").doesNotExist())
                .andExpect(header().exists("Strict-Transport-Security"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Frame-Options", "DENY"));

        mockMvc.perform(get("/actuator/health/readiness"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components").doesNotExist());

        mockMvc.perform(get("/actuator/health/qualquercoisa"))
                .andExpect(status().isUnauthorized());

        // 2. /actuator/prometheus e /actuator/metrics protegidos (401 sem auth, 403 sem audit.read, 200 com audit.read)
        mockMvc.perform(get("/actuator/prometheus"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().exists("X-Request-Id"));

        mockMvc.perform(get("/actuator/prometheus")
                        .header("X-Clareza-Verified-User-Email", "carla.leitura@example.invalid"))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/actuator/metrics")
                        .header("X-Clareza-Verified-User-Email", "carla.leitura@example.invalid"))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/actuator/prometheus")
                        .header("X-Clareza-Verified-User-Email", "ana.horizonte@example.invalid"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("http_server_requests")));

        // 3. Sanitização de X-Request-Id malicioso + headers de API
        MvcResult unauthResult = mockMvc.perform(get("/api/v1/me")
                        .header("X-Request-Id", "invalid!request@id#999"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(header().exists("Content-Security-Policy"))
                .andExpect(header().exists("Permissions-Policy"))
                .andReturn();
        String emittedReqId = unauthResult.getResponse().getHeader("X-Request-Id");
        assertNotEquals("invalid!request@id#999", emittedReqId);
        assertFalse(emittedReqId.contains("\r") || emittedReqId.contains("\n"));

        // 4. CORS estrito + preflight OPTIONS sem consumir cota
        mockMvc.perform(options("/api/v1/me")
                        .header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"));

        mockMvc.perform(options("/api/v1/me")
                        .header("Origin", "https://evil.example")
                        .header("Access-Control-Request-Method", "GET"))
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));

        for (int i = 0; i < 16; i++) {
            mockMvc.perform(options("/api/v1/me")
                            .header("Origin", "http://localhost:5173")
                            .header("Access-Control-Request-Method", "GET"))
                    .andExpect(status().isOk());
        }

        // 5. Rate Limit Estágio 1 (Pré-Auth IP) -> 429 RATE_LIMIT_EXCEEDED + Retry-After
        boolean hitPreAuth429 = false;
        for (int i = 0; i < 20; i++) {
            MvcResult res = mockMvc.perform(get("/api/v1/me")
                            .with(req -> {
                                req.setRemoteAddr("203.0.113.77");
                                return req;
                            }))
                    .andReturn();
            if (res.getResponse().getStatus() == 429) {
                assertTrue(res.getResponse().getHeader("Retry-After") != null);
                assertTrue(res.getResponse().getContentAsString().contains("RATE_LIMIT_EXCEEDED"));
                hitPreAuth429 = true;
                break;
            }
        }
        assertTrue(hitPreAuth429, "Rate limit pré-auth IP deveria retornar 429.");

        // 6. Rate Limit Estágio 2 (Pós-Auth Tenant/User read=5) -> 429 + Retry-After (usando carla.leitura para não consumir cota da ana)
        boolean hitPostAuth429 = false;
        for (int i = 0; i < 8; i++) {
            MvcResult res = mockMvc.perform(get("/api/v1/me")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.10");
                                return req;
                            })
                            .header("X-Clareza-Verified-User-Email", "carla.leitura@example.invalid"))
                    .andReturn();
            if (res.getResponse().getStatus() == 429) {
                assertTrue(res.getResponse().getHeader("Retry-After") != null);
                assertTrue(res.getResponse().getContentAsString().contains("RATE_LIMIT_EXCEEDED"));
                hitPostAuth429 = true;
                break;
            }
        }
        assertTrue(hitPostAuth429, "Rate limit pós-auth deveria retornar 429 após exceder burst.");

        // 7. Isolamento cross-tenant sob pool HikariCP restrito (maximum-pool-size=2)
        for (int i = 0; i < 4; i++) {
            String ip = "198.51.100." + (20 + i);
            mockMvc.perform(get("/api/v1/financial-parties")
                            .with(req -> { req.setRemoteAddr(ip); return req; })
                            .header("X-Clareza-Verified-User-Email", "ana.horizonte@example.invalid"))
                    .andExpect(status().isOk())
                    .andExpect(content().string(not(containsString("Atlantico"))));
            mockMvc.perform(get("/api/v1/financial-parties")
                            .with(req -> { req.setRemoteAddr(ip); return req; })
                            .header("X-Clareza-Verified-User-Email", "bruno.atlantico@example.invalid"))
                    .andExpect(status().isOk())
                    .andExpect(content().string(not(containsString("Horizonte"))));
        }

        // 8. Zero-PII em logs JSON inclusive durante falha de validação 422
        Logger rootLogger = (Logger) LoggerFactory.getLogger(Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        rootLogger.addAppender(appender);
        try {
            mockMvc.perform(post("/api/v1/financial-parties")
                            .with(req -> { req.setRemoteAddr("198.51.100.99"); return req; })
                            .header("X-Clareza-Verified-User-Email", "ana.horizonte@example.invalid")
                            .header("Idempotency-Key", "idem-pii-422-check")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {
                                      "legalName": "Empresa Sigilosa Teste",
                                      "documentNumber": "99988877766",
                                      "partyRole": "INVALID_ROLE",
                                      "email": "vazamento.pii@secreto.invalid"
                                    }
                                    """))
                    .andExpect(status().isUnprocessableEntity());

            // 9. Concorrência Virtual Threads: Idempotency-Key + Duplo Estorno + closePeriod vs createEntry
            List<AccessRow> rows = identityAccessDirectoryService.fetchAccessRowsByEmail("ana.horizonte@example.invalid");
            IdentitySummary summary = identityAccessDirectoryService.summarizeIdentityAccess(
                    rows, new ContextSelection(null, companyId, branchId)
            );
            AuthenticatedTenantContext ctx = identityAccessDirectoryService.toAuthenticatedContext(
                    summary, "req-vthread-001", true
            );

            int threads = 4;
            CountDownLatch ready = new CountDownLatch(threads);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<IdempotentResult<PartyView>>> futures = new ArrayList<>();
            CreatePartyRequest partyReq = new CreatePartyRequest(
                    branchId, "FORN-VT-01", "Fornecedor Concorrente SA", "Concorrente",
                    "55444333000199", "SUPPLIER", "sigilo.pii@fornecedor.invalid"
            );

            try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
                for (int i = 0; i < threads; i++) {
                    futures.add(executor.submit(() -> {
                        ready.countDown();
                        go.await();
                        return TenantContextHolder.runWithContext(ctx, () ->
                                catalogService.createParty("idem-vthread-party-0001", partyReq)
                        );
                    }));
                }
                ready.await();
                go.countDown();

                int createdCount = 0;
                int replayedCount = 0;
                for (Future<IdempotentResult<PartyView>> f : futures) {
                    IdempotentResult<PartyView> r = f.get();
                    if (r.replayed()) {
                        replayedCount++;
                    } else {
                        createdCount++;
                    }
                }
                assertEquals(1, createdCount);
                assertEquals(threads - 1, replayedCount);
            }

            // Corrida de duplo estorno simultâneo sobre o mesmo lançamento POSTED
            AccountingAccountView accA = TenantContextHolder.runWithContext(ctx, () ->
                    accountingService.createAccount("idem-vt-acc-a",
                            new CreateAccountingAccountRequest(null, "1.8.01", "Caixa VT", "ASSET", "DEBIT", null, true)).body()
            );
            AccountingAccountView accB = TenantContextHolder.runWithContext(ctx, () ->
                    accountingService.createAccount("idem-vt-acc-b",
                            new CreateAccountingAccountRequest(null, "3.8.01", "Receita VT", "REVENUE", "CREDIT", "GROSS_REVENUE", true)).body()
            );
            JournalEntryDetailView postedEntry = TenantContextHolder.runWithContext(ctx, () ->
                    accountingService.createEntry("idem-vt-je-1",
                            new CreateJournalEntryRequest(
                                    branchId, null, LocalDate.of(2026, 11, 10), "Lançamento corrida estorno",
                                    "MANUAL", null, true,
                                    List.of(
                                            new CreateJournalEntryLineRequest(accA.id(), null, null, "200.0000", "0.0000"),
                                            new CreateJournalEntryLineRequest(accB.id(), null, null, "0.0000", "200.0000")
                                    )
                            )).body()
            );

            CountDownLatch revReady = new CountDownLatch(2);
            CountDownLatch revGo = new CountDownLatch(1);
            AtomicInteger revOk = new AtomicInteger();
            AtomicInteger revConflict = new AtomicInteger();
            try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
                List<Future<?>> revFutures = new ArrayList<>();
                for (int i = 0; i < 2; i++) {
                    final int idx = i;
                    revFutures.add(executor.submit(() -> {
                        revReady.countDown();
                        revGo.await();
                        try {
                            TenantContextHolder.runWithContext(ctx, () ->
                                    accountingService.reverseEntry(
                                            postedEntry.id(),
                                            "idem-vt-rev-race-" + idx,
                                            new ReverseJournalEntryRequest("Estorno concorrente " + idx, LocalDate.of(2026, 11, 15), null)
                                    )
                            );
                            revOk.incrementAndGet();
                        } catch (ResourceConflictException ex) {
                            revConflict.incrementAndGet();
                        }
                        return null;
                    }));
                }
                revReady.await();
                revGo.countDown();
                for (Future<?> f : revFutures) {
                    f.get();
                }
            }
            assertEquals(1, revOk.get());
            assertEquals(1, revConflict.get());

            // Corrida entre closePeriod(2026, 12) e createEntry(2026-12-05) com pg_advisory_xact_lock
            CountDownLatch periodReady = new CountDownLatch(2);
            CountDownLatch periodGo = new CountDownLatch(1);
            AtomicInteger closeOk = new AtomicInteger();
            AtomicInteger entryOk = new AtomicInteger();
            AtomicInteger entryBlocked = new AtomicInteger();
            try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
                Future<?> fClose = executor.submit(() -> {
                    periodReady.countDown();
                    periodGo.await();
                    TenantContextHolder.runWithContext(ctx, () -> {
                        IdempotentResult<AccountingPeriodView> closed = accountingService.closePeriod(
                                2026, 12, "idem-vt-close-dec", new CloseAccountingPeriodRequest("Fechamento concorrente")
                        );
                        if ("CLOSED".equals(closed.body().status())) {
                            closeOk.incrementAndGet();
                        }
                    });
                    return null;
                });
                Future<?> fEntry = executor.submit(() -> {
                    periodReady.countDown();
                    periodGo.await();
                    try {
                        TenantContextHolder.runWithContext(ctx, () ->
                                accountingService.createEntry("idem-vt-entry-dec",
                                        new CreateJournalEntryRequest(
                                                branchId, null, LocalDate.of(2026, 12, 5), "Lançamento corrida período",
                                                "MANUAL", null, true,
                                                List.of(
                                                        new CreateJournalEntryLineRequest(accA.id(), null, null, "10.0000", "0.0000"),
                                                        new CreateJournalEntryLineRequest(accB.id(), null, null, "0.0000", "10.0000")
                                                )
                                        ))
                        );
                        entryOk.incrementAndGet();
                    } catch (ResourceConflictException ex) {
                        assertEquals("ACCOUNTING_PERIOD_CLOSED", ex.getCode());
                        entryBlocked.incrementAndGet();
                    }
                    return null;
                });
                periodReady.await();
                periodGo.countDown();
                fClose.get();
                fEntry.get();
            }
            assertEquals(1, closeOk.get());
            assertEquals(1, entryOk.get() + entryBlocked.get());

            // Métricas obrigatórias registradas no MeterRegistry com baixa cardinalidade
            assertTrue(meterRegistry.find("clareza.idempotency.requests.total")
                    .tag("operation", "financial.party.create")
                    .counter() != null);
            assertTrue(meterRegistry.find("clareza.accounting.entries.total")
                    .tag("source", "manual")
                    .counter() != null);
            assertTrue(meterRegistry.find("clareza.security.rate_limit.rejected.total")
                    .tag("scope", "pre_auth_ip")
                    .counter() != null);

            // Zero-PII nos logs JSON inclusive após falha 422 com rejectedValue
            ClarezaJsonLogLayout layout = new ClarezaJsonLogLayout();
            for (ILoggingEvent ev : appender.list) {
                String jsonLine = layout.doLayout(ev);
                assertFalse(jsonLine.contains("vazamento.pii@secreto.invalid"));
                assertFalse(jsonLine.contains("99988877766"));
                assertFalse(jsonLine.contains("sigilo.pii@fornecedor.invalid"));
                assertFalse(jsonLine.contains("55444333000199"));
                assertFalse(jsonLine.contains("ana.horizonte@example.invalid"));
            }
        } finally {
            rootLogger.detachAppender(appender);
        }
    }
}
