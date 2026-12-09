package br.com.mouraoclareza.iam.security;

import br.com.mouraoclareza.iam.security.RateLimitStore.Decision;
import br.com.mouraoclareza.shared.observability.ClarezaMetrics;
import br.com.mouraoclareza.shared.observability.RequestCorrelationFilter;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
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
 * Estágio 2 do Rate Limiting: proteção pós-autenticação por tenantId + userId (CLZ-024 / ADR-008 §3.4).
 * Instanciado explicitamente no SecurityFilterChain (sem @Component) para evitar dupla execução.
 */
public class AuthenticatedTenantRateLimitFilter extends OncePerRequestFilter {

    private static final Set<String> MUTATION_METHODS = Set.of("POST", "PUT", "PATCH", "DELETE");

    private final boolean enabled;
    private final int mutationPerMinute;
    private final int mutationBurst;
    private final int importPerMinute;
    private final int readPerMinute;
    private final int readBurst;
    private final RateLimitStore store;
    private final ObjectMapper objectMapper;
    private final ClarezaMetrics metrics;

    public AuthenticatedTenantRateLimitFilter(
            boolean enabled,
            int mutationPerMinute,
            int mutationBurst,
            int importPerMinute,
            int readPerMinute,
            int readBurst,
            RateLimitStore store,
            ObjectMapper objectMapper,
            ClarezaMetrics metrics
    ) {
        this.enabled = enabled;
        this.mutationPerMinute = mutationPerMinute;
        this.mutationBurst = mutationBurst;
        this.importPerMinute = importPerMinute;
        this.readPerMinute = readPerMinute;
        this.readBurst = readBurst;
        this.store = store;
        this.objectMapper = objectMapper;
        this.metrics = metrics;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        if (!enabled) {
            return true;
        }
        String uri = request.getRequestURI();
        return uri == null || !uri.startsWith("/api/v1/");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        AuthenticatedTenantContext ctx = TenantContextHolder.getNullableContext();
        if (ctx == null) {
            filterChain.doFilter(request, response);
            return;
        }

        String method = request.getMethod() != null ? request.getMethod().toUpperCase() : "GET";
        boolean isMutation = MUTATION_METHODS.contains(method);
        String scope = isMutation ? "mutation" : "read";

        int limit;
        int burst;
        String key;
        if (isMutation && "/api/v1/bank-statement-imports".equals(request.getRequestURI())) {
            limit = importPerMinute;
            burst = importPerMinute;
            key = "import:" + ctx.tenantId() + ":" + ctx.userId();
        } else if (isMutation) {
            limit = mutationPerMinute;
            burst = mutationBurst;
            key = "mutation:" + ctx.tenantId() + ":" + ctx.userId();
        } else {
            limit = readPerMinute;
            burst = readBurst;
            key = "read:" + ctx.tenantId() + ":" + ctx.userId();
        }

        Decision decision = store.tryConsume(key, limit, burst);
        if (!decision.allowed()) {
            if (metrics != null) {
                metrics.recordRateLimitRejected(scope);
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
        body.put("detail", "Limite de requisições excedido para o usuário/empresa.");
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
