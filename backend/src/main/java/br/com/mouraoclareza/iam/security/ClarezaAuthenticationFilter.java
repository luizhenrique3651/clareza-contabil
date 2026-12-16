package br.com.mouraoclareza.iam.security;

import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService;
import br.com.mouraoclareza.iam.application.IdentityAccessDirectoryService.ContextSelection;
import br.com.mouraoclareza.iam.domain.AccessRow;
import br.com.mouraoclareza.iam.domain.IdentitySummary;
import br.com.mouraoclareza.shared.domain.DomainIds;
import br.com.mouraoclareza.shared.exception.ClarezaException;
import br.com.mouraoclareza.shared.observability.ClarezaMetrics;
import br.com.mouraoclareza.shared.observability.RequestCorrelationFilter;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Filtro de autenticação e resolução de contexto multi-tenant:
 * 1. Resolve a identidade autenticada via app.resolve_session_token(token_hash) (SECURITY DEFINER)
 *    ou cabeçalhos de identidade verificada quando habilitado em perfil de teste;
 * 2. Valida X-Clareza-Tenant-Id, X-Clareza-Company-Id e X-Clareza-Branch-Id contra os vínculos ativos;
 * 3. Armazena IdentitySummary no request attribute para eliminar duplo round-trip em GET /api/v1/me (FIX-06);
 * 4. Popula SecurityContextHolder e TenantContextHolder e garante limpeza no bloco finally.
 */
@Component
public class ClarezaAuthenticationFilter extends OncePerRequestFilter {

    public static final String SESSION_COOKIE_NAME = "clareza_session";
    public static final String CURRENT_SESSION_ID_ATTR = "clareza.sessionId";
    public static final String TEST_EMAIL_HEADER = "X-Clareza-Verified-User-Email";
    public static final String OAI_EMAIL_HEADER = "oai-authenticated-user-email";
    public static final String IDENTITY_SUMMARY_REQUEST_ATTR = "clareza.identitySummary";

    private final IdentityAccessDirectoryService directoryService;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final ObjectMapper objectMapper;
    private final boolean allowHeaderIdentityFallback;
    private final ClarezaMetrics metrics;

    @Autowired
    public ClarezaAuthenticationFilter(
            IdentityAccessDirectoryService directoryService,
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            ObjectMapper objectMapper,
            ClarezaMetrics metrics,
            @Value("${clareza.security.allow-test-email-header:false}") boolean allowTestEmailHeader,
            @Value("${clareza.security.allow-header-identity-fallback:false}") boolean allowHeaderFallback
    ) {
        this.directoryService = directoryService;
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = transactionTemplate;
        this.objectMapper = objectMapper;
        this.metrics = metrics;
        this.allowHeaderIdentityFallback = allowTestEmailHeader || allowHeaderFallback;
    }

    private static final Pattern ME_SESSION_REVOKE_URI_PATTERN = Pattern.compile(
            "^/api/v1/me/sessions/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/revoke$"
    );

    private static final Set<String> PUBLIC_ACTUATOR_EXACT_PATHS = Set.of(
            "/actuator/health",
            "/actuator/health/liveness",
            "/actuator/health/readiness",
            "/actuator/info"
    );

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        if (path == null) {
            return false;
        }
        if (PUBLIC_ACTUATOR_EXACT_PATHS.contains(path)) {
            return true;
        }
        return "POST".equalsIgnoreCase(request.getMethod()) && "/api/v1/auth/login".equals(path);
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        try {
            SessionIdentity identity = resolveIdentity(request);
            if (identity != null) {
                String verifiedEmail = identity.email();
                if (identity.sessionId() != null) {
                    request.setAttribute(CURRENT_SESSION_ID_ATTR, identity.sessionId());
                }
                UUID tenantId = parseOptionalUuid(request.getHeader("X-Clareza-Tenant-Id"), "X-Clareza-Tenant-Id");
                UUID companyId = parseOptionalUuid(request.getHeader("X-Clareza-Company-Id"), "X-Clareza-Company-Id");
                UUID branchId = parseOptionalUuid(request.getHeader("X-Clareza-Branch-Id"), "X-Clareza-Branch-Id");

                List<AccessRow> rows = directoryService.fetchAccessRowsByEmail(verifiedEmail);
                IdentitySummary summary = directoryService.summarizeIdentityAccess(
                        rows,
                        new ContextSelection(tenantId, companyId, branchId)
                );
                request.setAttribute(IDENTITY_SUMMARY_REQUEST_ATTR, summary);

                String uri = request.getRequestURI();
                boolean allowWithoutBranch = "/api/v1/me".equals(uri)
                        || "/api/v1/auth/logout".equals(uri)
                        || "/api/v1/me/password".equals(uri)
                        || "/api/v1/me/sessions".equals(uri)
                        || (uri != null && ME_SESSION_REVOKE_URI_PATTERN.matcher(uri).matches());
                String requestId = resolveRequestId(request);
                AuthenticatedTenantContext tenantContext = directoryService.toAuthenticatedContext(
                        summary,
                        requestId,
                        !allowWithoutBranch
                );

                List<SimpleGrantedAuthority> authorities = tenantContext.permissions().stream()
                        .map(SimpleGrantedAuthority::new)
                        .toList();
                UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(
                        verifiedEmail,
                        null,
                        authorities
                );
                SecurityContextHolder.getContext().setAuthentication(auth);

                MDC.put("tenantId", tenantContext.tenantId().toString());
                MDC.put("companyId", tenantContext.activeCompanyId().toString());
                MDC.put("userId", tenantContext.userId().toString());
                if (tenantContext.activeBranchId() != null) {
                    MDC.put("branchId", tenantContext.activeBranchId().toString());
                }

                TenantContextHolder.runWithContext(tenantContext, () -> {
                    try {
                        filterChain.doFilter(request, response);
                    } catch (IOException | ServletException e) {
                        throw new RuntimeException(e);
                    }
                });
                return;
            }

            filterChain.doFilter(request, response);
        } catch (RuntimeException ex) {
            if (ex.getCause() instanceof IOException ioEx) {
                throw ioEx;
            }
            if (ex.getCause() instanceof ServletException servletEx) {
                throw servletEx;
            }
            if (ex instanceof ClarezaException clarezaEx) {
                if (metrics != null) {
                    metrics.recordAuthFailure("invalid_context");
                }
                writeProblemResponse(request, response, clarezaEx);
                return;
            }
            throw ex;
        } finally {
            TenantContextHolder.clear();
            SecurityContextHolder.clearContext();
        }
    }

    private SessionIdentity resolveIdentity(HttpServletRequest request) {
        String sessionToken = extractSessionToken(request);
        if (sessionToken != null && !sessionToken.isBlank()) {
            String tokenHash = sha256Hex(sessionToken.trim());
            List<SessionIdentity> identities = resolveSessionIdentitiesUnderClarityApp(tokenHash);
            if (!identities.isEmpty()) {
                return identities.getFirst();
            }
        }

        if (allowHeaderIdentityFallback) {
            String testEmail = request.getHeader(TEST_EMAIL_HEADER);
            if (testEmail == null || testEmail.isBlank()) {
                testEmail = request.getHeader(OAI_EMAIL_HEADER);
            }
            if (testEmail != null && !testEmail.isBlank()) {
                return new SessionIdentity(null, IdentityAccessDirectoryService.normalizeEmail(testEmail));
            }
        }

        return null;
    }

    private List<SessionIdentity> resolveSessionIdentitiesUnderClarityApp(String tokenHash) {
        if (transactionTemplate != null) {
            List<SessionIdentity> resolved = transactionTemplate.execute(status -> {
                jdbcTemplate.execute("SET LOCAL ROLE clarity_app");
                return jdbcTemplate.query(
                        "SELECT session_id, email FROM app.resolve_session_token(?)",
                        (rs, rowNum) -> new SessionIdentity(
                                rs.getObject("session_id", UUID.class),
                                rs.getString("email")
                        ),
                        tokenHash
                );
            });
            return resolved == null ? List.of() : resolved;
        }
        return jdbcTemplate.query(
                "SELECT session_id, email FROM app.resolve_session_token(?)",
                (rs, rowNum) -> new SessionIdentity(
                        rs.getObject("session_id", UUID.class),
                        rs.getString("email")
                ),
                tokenHash
        );
    }

    private record SessionIdentity(UUID sessionId, String email) {
    }

    public static String extractSessionToken(HttpServletRequest request) {
        String authHeader = request.getHeader("Authorization");
        if (authHeader != null && authHeader.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return authHeader.substring(7).trim();
        }
        Cookie[] cookies = request.getCookies();
        if (cookies != null) {
            for (Cookie cookie : cookies) {
                if (SESSION_COOKIE_NAME.equals(cookie.getName()) && cookie.getValue() != null) {
                    return cookie.getValue();
                }
            }
        }
        return null;
    }

    private UUID parseOptionalUuid(String raw, String headerName) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        return DomainIds.parseUuid(raw, headerName, "INVALID_CONTEXT_SELECTION");
    }

    private String resolveRequestId(HttpServletRequest request) {
        return RequestCorrelationFilter.resolveSanitizedRequestId(request);
    }

    private void writeProblemResponse(
            HttpServletRequest request,
            HttpServletResponse response,
            ClarezaException ex
    ) throws IOException {
        String slug = ex.getCode().toLowerCase(Locale.ROOT).replace('_', '-');
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", "https://clareza.example/problems/" + slug);
        body.put("title", ex.getCode());
        body.put("status", ex.getStatus());
        body.put("detail", ex.getMessage());
        body.put("instance", request.getRequestURI());
        body.put("code", ex.getCode());
        body.put("requestId", resolveRequestId(request));

        response.setStatus(ex.getStatus());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        objectMapper.writeValue(response.getWriter(), body);
    }

    public static String sha256Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 indisponível", e);
        }
    }
}
