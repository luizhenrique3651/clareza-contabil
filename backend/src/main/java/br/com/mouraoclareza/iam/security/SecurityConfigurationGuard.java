package br.com.mouraoclareza.iam.security;

import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Validador fail-fast de startup contra configurações inseguras em produção/staging (CLZ-024 / ADR-008 §3.3).
 */
@Component
public class SecurityConfigurationGuard {

    private static final Set<String> STRICT_PROFILES = Set.of("prod", "production", "staging");

    private final Environment environment;
    private final boolean allowHeaderIdentityFallback;
    private final boolean allowTestEmailHeader;
    private final boolean strictProductionMode;
    private final boolean corsAllowCredentials;
    private final List<String> corsAllowedOrigins;

    public SecurityConfigurationGuard(
            Environment environment,
            @Value("${clareza.security.allow-header-identity-fallback:false}") boolean allowHeaderIdentityFallback,
            @Value("${clareza.security.allow-test-email-header:false}") boolean allowTestEmailHeader,
            @Value("${clareza.security.strict-production-mode:false}") boolean strictProductionMode,
            @Value("${clareza.security.cors.allow-credentials:true}") boolean corsAllowCredentials,
            @Value("${clareza.security.cors.allowed-origins:http://localhost:5173}") List<String> corsAllowedOrigins
    ) {
        this.environment = environment;
        this.allowHeaderIdentityFallback = allowHeaderIdentityFallback;
        this.allowTestEmailHeader = allowTestEmailHeader;
        this.strictProductionMode = strictProductionMode;
        this.corsAllowCredentials = corsAllowCredentials;
        this.corsAllowedOrigins = corsAllowedOrigins == null ? List.of() : corsAllowedOrigins;
    }

    @PostConstruct
    public void validate() {
        boolean isStrict = strictProductionMode || Arrays.stream(environment.getActiveProfiles())
                .map(p -> p.trim().toLowerCase(Locale.ROOT))
                .anyMatch(STRICT_PROFILES::contains);

        if (isStrict && (allowHeaderIdentityFallback || allowTestEmailHeader)) {
            throw new IllegalStateException(
                    "Configuração insegura bloqueada: allow-header-identity-fallback e allow-test-email-header "
                            + "devem ser false em perfis prod/production/staging ou strict-production-mode=true."
            );
        }

        List<String> normalizedOrigins = corsAllowedOrigins.stream()
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();

        if (corsAllowCredentials && normalizedOrigins.stream().anyMatch(origin -> origin.contains("*"))) {
            throw new IllegalStateException(
                    "Configuração insegura bloqueada: CORS allowed-origins não pode conter '*' ou curingas quando allow-credentials=true."
            );
        }

        if (isStrict && normalizedOrigins.isEmpty()) {
            throw new IllegalStateException(
                    "Configuração insegura bloqueada: CORS allowed-origins não pode ser vazio em modo estrito."
            );
        }
    }
}
