package br.com.mouraoclareza.iam.security;

import br.com.mouraoclareza.iam.security.RateLimitStore.Decision;
import br.com.mouraoclareza.shared.observability.ClarezaMetrics;
import br.com.mouraoclareza.shared.observability.RequestCorrelationFilter;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * Estágio 1 do Rate Limiting: proteção pré-autenticação por IP (request.getRemoteAddr()) (CLZ-024 / ADR-008 §3.4).
 * Instanciado explicitamente no SecurityFilterChain (sem @Component) para evitar dupla execução.
 */
public class PreAuthIpRateLimitFilter extends OncePerRequestFilter {

    private static final Set<String> PROBE_PATHS = Set.of(
            "/actuator/health",
            "/actuator/health/liveness",
            "/actuator/health/readiness",
            "/actuator/info"
    );

    private final boolean enabled;
    private final int limitPerMinute;
    private final int burst;
    private final RateLimitStore store;
    private final ObjectMapper objectMapper;
    private final ClarezaMetrics metrics;

    public PreAuthIpRateLimitFilter(
            boolean enabled,
            int limitPerMinute,
            int burst,
            RateLimitStore store,
            ObjectMapper objectMapper,
            ClarezaMetrics metrics
    ) {
        this.enabled = enabled;
        this.limitPerMinute = limitPerMinute;
        this.burst = burst;
        this.store = store;
        this.objectMapper = objectMapper;
        this.metrics = metrics;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        if (!enabled) {
            return true;
        }
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }
        return PROBE_PATHS.contains(request.getRequestURI());
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String key = "pre_auth_ip:" + request.getRemoteAddr();
        Decision decision = store.tryConsume(key, limitPerMinute, burst);
        if (!decision.allowed()) {
            if (metrics != null) {
                metrics.recordRateLimitRejected("pre_auth_ip");
            }
            writeTooManyRequests(request, response, decision.retryAfterSeconds());
            return;
        }
        filterChain.doFilter(request, response);
    }

    private void writeTooManyRequests(
            HttpServletRequest request,
            HttpServletResponse response,
            long retryAfterSeconds
    ) throws IOException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", "https://clareza.example/problems/rate-limit-exceeded");
        body.put("title", "Too Many Requests");
        body.put("status", 429);
        body.put("detail", "Limite de requisições excedido. Tente novamente em instantes.");
        body.put("instance", request.getRequestURI());
        body.put("code", "RATE_LIMIT_EXCEEDED");
        body.put("requestId", RequestCorrelationFilter.resolveSanitizedRequestId(request));

        response.setStatus(429);
        response.setHeader("Retry-After", Long.toString(retryAfterSeconds));
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        objectMapper.writeValue(response.getWriter(), body);
    }
}
