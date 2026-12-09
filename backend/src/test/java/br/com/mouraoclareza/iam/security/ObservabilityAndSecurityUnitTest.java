package br.com.mouraoclareza.iam.security;

import br.com.mouraoclareza.shared.observability.ClarezaMetrics;
import br.com.mouraoclareza.shared.observability.RequestCorrelationFilter;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ObservabilityAndSecurityUnitTest {

    @Test
    @DisplayName("Deve normalizar tag operation removendo sufixo :id e caindo em other fora da allowlist")
    void shouldNormalizeOperationTagForLowCardinality() {
        assertEquals("accounting.entry.post", ClarezaMetrics.normalizeOperationTag("accounting.entry.post:" + UUID.randomUUID()));
        assertEquals("financial.record.settle", ClarezaMetrics.normalizeOperationTag("financial.record.settle:" + UUID.randomUUID()));
        assertEquals("financial.record.reverse", ClarezaMetrics.normalizeOperationTag("financial.record.reverse:" + UUID.randomUUID() + ":" + UUID.randomUUID()));
        assertEquals("other", ClarezaMetrics.normalizeOperationTag("unexpected.op." + UUID.randomUUID()));
        assertEquals("other", ClarezaMetrics.normalizeOperationTag(null));
    }

    @Test
    @DisplayName("RequestCorrelationFilter deve sanitizar X-Request-Id malicioso, truncar httpPath e limpar MDC")
    void shouldSanitizeRequestIdAndClearMdc() throws Exception {
        RequestCorrelationFilter filter = new RequestCorrelationFilter();
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "///api///v1/" + "a".repeat(200));
        req.addHeader("X-Request-Id", "evil\r\nX-Injected: true");
        MockHttpServletResponse res = new MockHttpServletResponse();

        final String[] capturedPath = new String[1];
        FilterChain chain = (r, s) -> capturedPath[0] = MDC.get("httpPath");

        filter.doFilter(req, res, chain);

        String sanitized = (String) req.getAttribute(RequestCorrelationFilter.REQUEST_ID_ATTR);
        assertNotNull(sanitized);
        assertNotEquals("evil\r\nX-Injected: true", sanitized);
        assertTrue(RequestCorrelationFilter.VALID_REQUEST_ID.matcher(sanitized).matches());
        assertEquals(sanitized, res.getHeader("X-Request-Id"));
        assertTrue(capturedPath[0].startsWith("/api/v1/"));
        assertEquals(160, capturedPath[0].length());
        assertNull(MDC.get("requestId"));
    }

    @Test
    @DisplayName("RateLimitStore deve aplicar limite e evicção LRU determinística ao atingir maxEntries")
    void shouldEnforceRateLimitAndBoundedLruStore() {
        Clock clock = Clock.fixed(Instant.parse("2026-12-06T12:00:00Z"), ZoneOffset.UTC);
        RateLimitStore store = new RateLimitStore(3, clock);

        assertTrue(store.tryConsume("k1", 2, 2).allowed());
        assertTrue(store.tryConsume("k1", 2, 2).allowed());
        RateLimitStore.Decision rejected = store.tryConsume("k1", 2, 2);
        assertFalse(rejected.allowed());
        assertTrue(rejected.retryAfterSeconds() >= 1);

        assertTrue(store.tryConsume("k2", 2, 2).allowed());
        assertTrue(store.tryConsume("k3", 2, 2).allowed());
        RateLimitStore.Decision saturated = store.tryConsume("k4", 2, 2);
        assertFalse(saturated.allowed());
        assertTrue(saturated.retryAfterSeconds() >= 1);
        assertEquals(3, store.size());
    }

    @Test
    @DisplayName("SecurityConfigurationGuard deve falhar no startup para fallback de header em prod/staging ou CORS wildcard")
    void shouldFailFastOnInsecureProductionConfiguration() {
        MockEnvironment prodEnv = new MockEnvironment().withProperty("spring.profiles.active", "PROD");
        prodEnv.setActiveProfiles("PROD");

        SecurityConfigurationGuard badHeaderGuard = new SecurityConfigurationGuard(
                prodEnv, true, false, false, true, List.of("https://app.clareza.example")
        );
        assertThrows(IllegalStateException.class, badHeaderGuard::validate);

        MockEnvironment devEnv = new MockEnvironment();
        SecurityConfigurationGuard badCorsGuard = new SecurityConfigurationGuard(
                devEnv, false, false, false, true, List.of("https://*.clareza.example")
        );
        assertThrows(IllegalStateException.class, badCorsGuard::validate);

        SecurityConfigurationGuard validGuard = new SecurityConfigurationGuard(
                prodEnv, false, false, true, true, List.of("https://app.clareza.example")
        );
        assertDoesNotThrow(validGuard::validate);
    }
}
