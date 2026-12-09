package br.com.mouraoclareza.iam.domain;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Modelos de domínio puro para autenticação por e-mail/senha e sessão revogável.
 */
public final class AuthModels {

    private AuthModels() {
    }

    public record LoginUserView(
            UUID id,
            String email,
            String name
    ) {
    }

    public record LoginResponse(
            boolean authenticated,
            OffsetDateTime expiresAt,
            LoginUserView user
    ) {
    }

    public record LoginSessionResult(
            String rawToken,
            LoginResponse response
    ) {
    }
}
