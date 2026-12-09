package br.com.mouraoclareza.iam.presentation;

import br.com.mouraoclareza.iam.application.AuthService;
import br.com.mouraoclareza.iam.domain.AuthModels.LoginResponse;
import br.com.mouraoclareza.iam.domain.AuthModels.LoginSessionResult;
import br.com.mouraoclareza.iam.security.ClarezaAuthenticationFilter;
import br.com.mouraoclareza.shared.observability.RequestCorrelationFilter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Objects;

/**
 * Endpoints de autenticação por e-mail/senha com sessão revogável HttpOnly (V8/V9/V12).
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService authService;
    private final boolean hstsEnabled;

    public AuthController(
            AuthService authService,
            @Value("${clareza.security.headers.hsts-enabled:false}") boolean hstsEnabled
    ) {
        this.authService = Objects.requireNonNull(authService, "authService must not be null");
        this.hstsEnabled = hstsEnabled;
    }

    @PostMapping("/login")
    public ResponseEntity<LoginResponse> login(
            @RequestBody(required = false) LoginRequest body,
            HttpServletRequest request,
            HttpServletResponse response
    ) {
        String requestId = RequestCorrelationFilter.resolveSanitizedRequestId(request);
        LoginSessionResult result = authService.login(
                body != null ? body.email() : null,
                body != null ? body.password() : null,
                request.getRemoteAddr(),
                request.getHeader("User-Agent"),
                requestId
        );

        boolean secureCookie = request.isSecure() || hstsEnabled;
        ResponseCookie cookie = ResponseCookie.from(ClarezaAuthenticationFilter.SESSION_COOKIE_NAME, result.rawToken())
                .httpOnly(true)
                .secure(secureCookie)
                .sameSite("Lax")
                .path("/")
                .maxAge(AuthService.SESSION_TTL)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());

        return ResponseEntity.ok(result.response());
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(
            HttpServletRequest request,
            HttpServletResponse response
    ) {
        String rawToken = ClarezaAuthenticationFilter.extractSessionToken(request);
        authService.logout(rawToken, request.getRemoteAddr(), request.getHeader("User-Agent"));

        boolean secureCookie = request.isSecure() || hstsEnabled;
        ResponseCookie expiredCookie = ResponseCookie.from(ClarezaAuthenticationFilter.SESSION_COOKIE_NAME, "")
                .httpOnly(true)
                .secure(secureCookie)
                .sameSite("Lax")
                .path("/")
                .maxAge(0)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, expiredCookie.toString());

        return ResponseEntity.noContent().build();
    }

    public record LoginRequest(String email, String password) {
    }
}
