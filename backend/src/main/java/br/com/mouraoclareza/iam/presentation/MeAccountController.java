package br.com.mouraoclareza.iam.presentation;

import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.iam.application.IamUserAndSessionService;
import br.com.mouraoclareza.iam.domain.IamAdminModels.ChangeOwnPasswordRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.PasswordChangeResultView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.SessionRevokeResultView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UserSessionView;
import br.com.mouraoclareza.iam.security.ClarezaAuthenticationFilter;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.IdempotentResult;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Objects;
import java.util.UUID;

/**
 * Endpoints de autoatendimento da conta do usuário autenticado (CLZ-027 / ADR-009):
 * Troca própria de senha e gestão das próprias sessões.
 */
@RestController
@RequestMapping("/api/v1/me")
public class MeAccountController {

    private final IamUserAndSessionService userAndSessionService;
    private final boolean hstsEnabled;

    public MeAccountController(
            IamUserAndSessionService userAndSessionService,
            @Value("${clareza.security.headers.hsts-enabled:false}") boolean hstsEnabled
    ) {
        this.userAndSessionService = Objects.requireNonNull(userAndSessionService);
        this.hstsEnabled = hstsEnabled;
    }

    @PostMapping("/password")
    public ResponseEntity<PasswordChangeResultView> changeOwnPassword(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) ChangeOwnPasswordRequest body,
            HttpServletRequest request
    ) {
        UUID currentSessionId = currentSessionId(request);
        IdempotentResult<PasswordChangeResultView> result =
                userAndSessionService.changeOwnPassword(body, currentSessionId, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/sessions")
    public ResponseEntity<CursorPageResponse<UserSessionView>> listOwnSessions(
            @RequestParam(value = "activeOnly", defaultValue = "false") Boolean activeOnly,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "50") int limit,
            HttpServletRequest request
    ) {
        UUID currentSessionId = currentSessionId(request);
        return ResponseEntity.ok(
                userAndSessionService.listOwnSessions(activeOnly, currentSessionId, cursor, limit)
        );
    }

    @PostMapping("/sessions/{id}/revoke")
    public ResponseEntity<SessionRevokeResultView> revokeOwnSession(
            @PathVariable("id") UUID id,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            HttpServletRequest request,
            HttpServletResponse response
    ) {
        UUID currentSessionId = currentSessionId(request);
        IdempotentResult<SessionRevokeResultView> result =
                userAndSessionService.revokeOwnSession(id, currentSessionId, idempotencyKey);

        if (result.body() != null && result.body().wasCurrentSession()) {
            boolean secureCookie = request.isSecure() || hstsEnabled;
            ResponseCookie expiredCookie = ResponseCookie.from(ClarezaAuthenticationFilter.SESSION_COOKIE_NAME, "")
                    .httpOnly(true)
                    .secure(secureCookie)
                    .sameSite("Lax")
                    .path("/")
                    .maxAge(0)
                    .build();
            response.addHeader(HttpHeaders.SET_COOKIE, expiredCookie.toString());
        }

        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    private static UUID currentSessionId(HttpServletRequest request) {
        Object attr = request.getAttribute(ClarezaAuthenticationFilter.CURRENT_SESSION_ID_ATTR);
        return attr instanceof UUID uuid ? uuid : null;
    }
}
