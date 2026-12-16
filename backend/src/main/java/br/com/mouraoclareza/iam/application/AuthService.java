package br.com.mouraoclareza.iam.application;

import br.com.mouraoclareza.iam.domain.AuthModels.LoginResponse;
import br.com.mouraoclareza.iam.domain.AuthModels.LoginSessionResult;
import br.com.mouraoclareza.iam.domain.AuthModels.LoginUserView;
import br.com.mouraoclareza.iam.security.ClarezaAuthenticationFilter;
import br.com.mouraoclareza.shared.audit.AuditTrailService;
import br.com.mouraoclareza.shared.exception.ClarezaException;
import br.com.mouraoclareza.shared.exception.ValidationErrorItem;
import br.com.mouraoclareza.shared.observability.ClarezaMetrics;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.RlsTransactionExecutor;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Serviço de autenticação por e-mail/senha com sessão revogável em user_sessions (V8/V9/V12).
 * Garante proteção constant-time contra enumeração de usuários e zero PII em logs.
 */
@Service
public class AuthService {

    public static final Duration SESSION_TTL = Duration.ofHours(12);
    private static final int MAX_EMAIL_LENGTH = 254;
    // Contrato OpenAPI aceita até 128 chars; BCrypt considera até 72 bytes UTF-8.
    private static final int MAX_PASSWORD_LENGTH = 128;
    private static final int MAX_USER_AGENT_LENGTH = 500;
    private static final Pattern EMAIL_FORMAT_PATTERN = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final BCryptPasswordEncoder PASSWORD_ENCODER = new BCryptPasswordEncoder();
    private static final String DUMMY_BCRYPT_HASH =
            PASSWORD_ENCODER.encode("clareza-dummy-constant-time-secret-2026");

    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final RlsTransactionExecutor rlsTransactionExecutor;
    private final AuditTrailService auditTrailService;
    private final ClarezaMetrics metrics;
    private final Clock clock;

    public AuthService(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            RlsTransactionExecutor rlsTransactionExecutor,
            AuditTrailService auditTrailService,
            ClarezaMetrics metrics,
            Clock clock
    ) {
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate, "jdbcTemplate must not be null");
        this.transactionTemplate = Objects.requireNonNull(transactionTemplate, "transactionTemplate must not be null");
        this.rlsTransactionExecutor = Objects.requireNonNull(rlsTransactionExecutor, "rlsTransactionExecutor must not be null");
        this.auditTrailService = Objects.requireNonNull(auditTrailService, "auditTrailService must not be null");
        this.metrics = metrics;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
    }

    public LoginSessionResult login(
            String rawEmail,
            String rawPassword,
            String remoteAddr,
            String userAgent,
            String requestId
    ) {
        String normalizedEmail = validateAndNormalizeCredentials(rawEmail, rawPassword);
        String ipHash = hashIp(remoteAddr);
        String safeUserAgent = sanitizeUserAgent(userAgent);

        return transactionTemplate.execute(status -> {
            jdbcTemplate.execute("SET LOCAL ROLE clarity_app");
            List<CredentialRow> rows = jdbcTemplate.query(
                    "SELECT tenant_id, user_id, email, display_name, password_hash FROM app.resolve_login_credentials(?)",
                    (rs, rowNum) -> new CredentialRow(
                            rs.getObject("tenant_id", UUID.class),
                            rs.getObject("user_id", UUID.class),
                            rs.getString("email"),
                            rs.getString("display_name"),
                            rs.getString("password_hash")
                    ),
                    normalizedEmail
            );

            CredentialRow row = rows.isEmpty() ? null : rows.getFirst();
            if (row == null || !isBcryptHash(row.passwordHash())) {
                PASSWORD_ENCODER.matches(rawPassword, DUMMY_BCRYPT_HASH);
                recordInvalidCredentials();
                throw invalidCredentialsException();
            }

            if (!PASSWORD_ENCODER.matches(rawPassword, row.passwordHash())) {
                recordInvalidCredentials();
                throw invalidCredentialsException();
            }

            jdbcTemplate.queryForObject(
                    "SELECT set_config('app.tenant_id', ?, true), set_config('app.user_id', ?, true)",
                    (rs, rowNum) -> rs.getString(1),
                    row.tenantId().toString(),
                    row.userId().toString()
            );

            jdbcTemplate.update(
                    "UPDATE users SET last_login_at = now() WHERE tenant_id = ? AND id = ?",
                    row.tenantId(),
                    row.userId()
            );

            byte[] tokenBytes = new byte[32];
            SECURE_RANDOM.nextBytes(tokenBytes);
            String rawToken = Base64.getUrlEncoder().withoutPadding().encodeToString(tokenBytes);
            String tokenHash = ClarezaAuthenticationFilter.sha256Hex(rawToken);

            UUID sessionId = UUID.randomUUID();
            OffsetDateTime now = OffsetDateTime.now(clock);
            OffsetDateTime expiresAt = now.plus(SESSION_TTL);

            jdbcTemplate.update(
                    """
                    INSERT INTO user_sessions (
                        id, tenant_id, user_id, authentication_source,
                        token_hash, ip_hash, user_agent, expires_at
                    ) VALUES (?, ?, ?, 'password-session', ?, ?, ?, ?)
                    """,
                    sessionId,
                    row.tenantId(),
                    row.userId(),
                    tokenHash,
                    ipHash,
                    safeUserAgent,
                    Timestamp.from(expiresAt.toInstant())
            );

            auditTrailService.recordAuthAuditLog(
                    row.tenantId(),
                    row.userId(),
                    sessionId,
                    "AUTH_LOGIN",
                    sessionId,
                    Map.of(
                            "authenticationSource", "password-session",
                            "expiresAt", expiresAt.toString()
                    ),
                    ipHash,
                    safeUserAgent,
                    requestId
            );

            return new LoginSessionResult(
                    rawToken,
                    new LoginResponse(
                            true,
                            expiresAt,
                            new LoginUserView(row.userId(), row.email(), row.displayName())
                    )
            );
        });
    }

    public void logout(String rawToken, String remoteAddr, String userAgent) {
        String ipHash = hashIp(remoteAddr);
        String safeUserAgent = sanitizeUserAgent(userAgent);
        String tokenHash = (rawToken != null && !rawToken.isBlank())
                ? ClarezaAuthenticationFilter.sha256Hex(rawToken.trim())
                : null;

        rlsTransactionExecutor.executeInTenantTransaction(() -> {
            AuthenticatedTenantContext context = TenantContextHolder.getRequiredContext();
            UUID revokedSessionId = null;
            if (tokenHash != null) {
                List<UUID> revokedIds = jdbcTemplate.query(
                        """
                        UPDATE user_sessions
                        SET revoked_at = now()
                        WHERE token_hash = ?
                          AND revoked_at IS NULL
                        RETURNING id
                        """,
                        (rs, rowNum) -> rs.getObject("id", UUID.class),
                        tokenHash
                );
                if (!revokedIds.isEmpty()) {
                    revokedSessionId = revokedIds.getFirst();
                }
            }

            auditTrailService.recordAuthAuditLog(
                    context.tenantId(),
                    context.userId(),
                    revokedSessionId,
                    "AUTH_LOGOUT",
                    revokedSessionId,
                    Map.of("revoked", revokedSessionId != null),
                    ipHash,
                    safeUserAgent,
                    context.requestId()
            );
            return null;
        });
    }

    private String validateAndNormalizeCredentials(String rawEmail, String rawPassword) {
        List<ValidationErrorItem> errors = new ArrayList<>();
        String trimmedEmail = rawEmail == null ? "" : rawEmail.trim();
        if (trimmedEmail.isEmpty()) {
            errors.add(new ValidationErrorItem("email", "REQUIRED", "E-mail é obrigatório."));
        } else if (trimmedEmail.length() > MAX_EMAIL_LENGTH) {
            errors.add(new ValidationErrorItem("email", "MAX_LENGTH", "E-mail deve ter no máximo 254 caracteres."));
        } else if (!EMAIL_FORMAT_PATTERN.matcher(trimmedEmail).matches()) {
            errors.add(new ValidationErrorItem("email", "INVALID_FORMAT", "E-mail inválido."));
        }

        if (rawPassword == null || rawPassword.isBlank()) {
            errors.add(new ValidationErrorItem("password", "REQUIRED", "Senha é obrigatória."));
        } else if (rawPassword.length() > MAX_PASSWORD_LENGTH) {
            errors.add(new ValidationErrorItem("password", "MAX_LENGTH", "Senha deve ter no máximo 128 caracteres."));
        }

        if (!errors.isEmpty()) {
            throw new ClarezaException(422, "VALIDATION_ERROR", "Falha de validação nos dados informados.", errors);
        }
        return trimmedEmail.toLowerCase(Locale.ROOT);
    }

    private static boolean isBcryptHash(String hash) {
        return hash != null
                && (hash.startsWith("$2a$") || hash.startsWith("$2b$") || hash.startsWith("$2y$"));
    }

    private void recordInvalidCredentials() {
        if (metrics != null) {
            metrics.recordAuthFailure("invalid_credentials");
        }
    }

    private static ClarezaException invalidCredentialsException() {
        return new ClarezaException(401, "INVALID_CREDENTIALS", "E-mail ou senha inválidos.");
    }

    private static String hashIp(String remoteAddr) {
        if (remoteAddr == null || remoteAddr.isBlank()) {
            return null;
        }
        return ClarezaAuthenticationFilter.sha256Hex(remoteAddr.trim());
    }

    private static String sanitizeUserAgent(String userAgent) {
        if (userAgent == null || userAgent.isBlank()) {
            return null;
        }
        String trimmed = userAgent.trim();
        return trimmed.length() <= MAX_USER_AGENT_LENGTH ? trimmed : trimmed.substring(0, MAX_USER_AGENT_LENGTH);
    }

    private record CredentialRow(
            UUID tenantId,
            UUID userId,
            String email,
            String displayName,
            String passwordHash
    ) {
    }
}
