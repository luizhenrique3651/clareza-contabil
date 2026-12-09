package br.com.mouraoclareza.shared.web;

import br.com.mouraoclareza.shared.exception.ClarezaException;
import br.com.mouraoclareza.shared.exception.ValidationErrorItem;
import br.com.mouraoclareza.shared.observability.RequestCorrelationFilter;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Handler global RFC 9457 (Problem Details for HTTP APIs) compatível com o contrato
 * https://clareza.example/problems/<code> exigido pelo frontend e pela suíte de regressão.
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(ClarezaException.class)
    public ResponseEntity<Map<String, Object>> handleClarezaException(
            ClarezaException ex,
            HttpServletRequest request
    ) {
        String codeSlug = ex.getCode().toLowerCase(Locale.ROOT).replace('_', '-');
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", "https://clareza.example/problems/" + codeSlug);
        body.put("title", titleForStatus(ex.getStatus()));
        body.put("status", ex.getStatus());
        body.put("detail", ex.getMessage());
        body.put("instance", request.getRequestURI());
        body.put("code", ex.getCode());
        body.put("requestId", resolveRequestId(request));
        if (ex.getErrors() != null && !ex.getErrors().isEmpty()) {
            body.put("errors", ex.getErrors());
        }
        return ResponseEntity
                .status(ex.getStatus())
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(body);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Map<String, Object>> handleBeanValidationException(
            MethodArgumentNotValidException ex,
            HttpServletRequest request
    ) {
        List<ValidationErrorItem> items = ex.getBindingResult().getFieldErrors().stream()
                .map(err -> new ValidationErrorItem(
                        err.getField(),
                        "INVALID_FIELD",
                        err.getDefaultMessage() != null ? err.getDefaultMessage() : "Valor inválido."
                ))
                .toList();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", "https://clareza.example/problems/validation-error");
        body.put("title", "Unprocessable Entity");
        body.put("status", HttpStatus.UNPROCESSABLE_ENTITY.value());
        body.put("detail", "Falha de validação nos dados informados.");
        body.put("instance", request.getRequestURI());
        body.put("code", "VALIDATION_ERROR");
        body.put("requestId", resolveRequestId(request));
        body.put("errors", items);

        return ResponseEntity
                .status(HttpStatus.UNPROCESSABLE_ENTITY)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(body);
    }

    @ExceptionHandler(DataAccessException.class)
    public ResponseEntity<Map<String, Object>> handleDataAccessException(
            DataAccessException ex,
            HttpServletRequest request
    ) {
        String sqlState = extractSqlState(ex);
        log.error("Database access error class={} sqlState={}", ex.getClass().getSimpleName(), sqlState);
        return internalServerError(request);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, Object>> handleUnexpectedException(
            Exception ex,
            HttpServletRequest request
    ) {
        log.error("Unexpected error class={}", ex.getClass().getSimpleName());
        return internalServerError(request);
    }

    private ResponseEntity<Map<String, Object>> internalServerError(HttpServletRequest request) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", "https://clareza.example/problems/internal-error");
        body.put("title", "Internal Server Error");
        body.put("status", HttpStatus.INTERNAL_SERVER_ERROR.value());
        body.put("detail", "Erro interno inesperado ao processar a requisição.");
        body.put("instance", request.getRequestURI());
        body.put("code", "INTERNAL_ERROR");
        body.put("requestId", resolveRequestId(request));
        return ResponseEntity
                .status(HttpStatus.INTERNAL_SERVER_ERROR)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(body);
    }

    private static String extractSqlState(Throwable ex) {
        Throwable current = ex;
        while (current != null) {
            if (current instanceof SQLException sqlEx && sqlEx.getSQLState() != null) {
                return sqlEx.getSQLState();
            }
            current = current.getCause();
        }
        return "UNKNOWN";
    }

    private String resolveRequestId(HttpServletRequest request) {
        AuthenticatedTenantContext ctx = TenantContextHolder.getNullableContext();
        if (ctx != null && ctx.requestId() != null) {
            return ctx.requestId();
        }
        return RequestCorrelationFilter.resolveSanitizedRequestId(request);
    }

    private String titleForStatus(int status) {
        HttpStatus resolved = HttpStatus.resolve(status);
        return resolved != null ? resolved.getReasonPhrase() : "Application Error";
    }
}
