package br.com.mouraoclareza.shared.observability;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Filtro mais externo de correlação e sanitização de X-Request-Id / MDC (CLZ-023 / ADR-008 §2.1).
 * Instanciado explicitamente no SecurityFilterChain (sem @Component) para evitar dupla execução.
 */
public class RequestCorrelationFilter extends OncePerRequestFilter {

    public static final String REQUEST_ID_ATTR = "clareza.requestId";
    public static final String REQUEST_ID_HEADER = "X-Request-Id";
    public static final Pattern VALID_REQUEST_ID = Pattern.compile("^[A-Za-z0-9._-]{8,64}$");

    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\r\\n\\t\\p{Cntrl}]");
    private static final int MAX_HTTP_PATH_LENGTH = 160;

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String requestId = sanitizeRequestId(request.getHeader(REQUEST_ID_HEADER));
        String httpMethod = sanitizeControlChars(request.getMethod(), 16);
        String httpPath = sanitizeHttpPath(request.getRequestURI());

        request.setAttribute(REQUEST_ID_ATTR, requestId);
        response.setHeader(REQUEST_ID_HEADER, requestId);

        MDC.put("requestId", requestId);
        if (!httpMethod.isEmpty()) {
            MDC.put("httpMethod", httpMethod);
        }
        if (!httpPath.isEmpty()) {
            MDC.put("httpPath", httpPath);
        }

        try {
            filterChain.doFilter(request, response);
        } finally {
            MDC.clear();
        }
    }

    public static String sanitizeRequestId(String raw) {
        if (raw == null) {
            return UUID.randomUUID().toString();
        }
        String trimmed = raw.trim();
        if (!VALID_REQUEST_ID.matcher(trimmed).matches()) {
            return UUID.randomUUID().toString();
        }
        return trimmed;
    }

    public static String resolveSanitizedRequestId(HttpServletRequest request) {
        if (request != null) {
            Object attr = request.getAttribute(REQUEST_ID_ATTR);
            if (attr instanceof String s && !s.isBlank()) {
                return s;
            }
        }
        return UUID.randomUUID().toString();
    }

    public static String sanitizeHttpPath(String raw) {
        String cleaned = sanitizeControlChars(raw, Integer.MAX_VALUE);
        if (cleaned.isEmpty()) {
            return "";
        }
        String normalized = cleaned.replaceAll("/+", "/");
        if (normalized.length() > MAX_HTTP_PATH_LENGTH) {
            return normalized.substring(0, MAX_HTTP_PATH_LENGTH);
        }
        return normalized;
    }

    public static String sanitizeControlChars(String raw, int maxLen) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String cleaned = CONTROL_CHARS.matcher(raw).replaceAll("");
        if (cleaned.length() > maxLen) {
            return cleaned.substring(0, maxLen);
        }
        return cleaned;
    }
}
