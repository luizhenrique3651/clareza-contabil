package br.com.mouraoclareza.iam.presentation;

import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.iam.application.IamOrganizationService;
import br.com.mouraoclareza.iam.application.IamUserAndSessionService;
import br.com.mouraoclareza.iam.domain.IamAdminModels.AdminResetPasswordRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.CreateBranchRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.CreateCompanyRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.CreateMembershipRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.CreateUserRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamBranchView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamCompanyView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamMembershipView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamRoleListResponse;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamUserView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.PasswordChangeResultView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.SessionRevokeResultView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UpdateBranchRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UpdateCompanyRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UpdateMembershipRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UpdateUserRequest;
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
import org.springframework.web.bind.annotation.PatchMapping;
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
 * Endpoints administrativos IAM (CLZ-026 & CLZ-027 / ADR-009):
 * Empresas, Filiais, Papéis, Usuários, Memberships e Sessões.
 */
@RestController
@RequestMapping("/api/v1/iam")
public class IamAdministrationController {

    private final IamOrganizationService organizationService;
    private final IamUserAndSessionService userAndSessionService;
    private final boolean hstsEnabled;

    public IamAdministrationController(
            IamOrganizationService organizationService,
            IamUserAndSessionService userAndSessionService,
            @Value("${clareza.security.headers.hsts-enabled:false}") boolean hstsEnabled
    ) {
        this.organizationService = Objects.requireNonNull(organizationService);
        this.userAndSessionService = Objects.requireNonNull(userAndSessionService);
        this.hstsEnabled = hstsEnabled;
    }

    @GetMapping("/companies")
    public ResponseEntity<CursorPageResponse<IamCompanyView>> listCompanies(
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "50") int limit
    ) {
        return ResponseEntity.ok(organizationService.listCompanies(status, cursor, limit));
    }

    @PostMapping("/companies")
    public ResponseEntity<IamCompanyView> createCompany(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CreateCompanyRequest body
    ) {
        IdempotentResult<IamCompanyView> result = organizationService.createCompany(body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @PatchMapping("/companies/{id}")
    public ResponseEntity<IamCompanyView> updateCompany(
            @PathVariable("id") UUID id,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) UpdateCompanyRequest body
    ) {
        IdempotentResult<IamCompanyView> result = organizationService.updateCompany(id, body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/branches")
    public ResponseEntity<CursorPageResponse<IamBranchView>> listBranches(
            @RequestParam(value = "companyId", required = false) UUID companyId,
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "50") int limit
    ) {
        return ResponseEntity.ok(organizationService.listBranches(companyId, status, cursor, limit));
    }

    @PostMapping("/branches")
    public ResponseEntity<IamBranchView> createBranch(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CreateBranchRequest body
    ) {
        IdempotentResult<IamBranchView> result = organizationService.createBranch(body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @PatchMapping("/branches/{id}")
    public ResponseEntity<IamBranchView> updateBranch(
            @PathVariable("id") UUID id,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) UpdateBranchRequest body
    ) {
        IdempotentResult<IamBranchView> result = organizationService.updateBranch(id, body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/roles")
    public ResponseEntity<IamRoleListResponse> listRoles() {
        return ResponseEntity.ok(organizationService.listRoles());
    }

    @GetMapping("/users")
    public ResponseEntity<CursorPageResponse<IamUserView>> listUsers(
            @RequestParam(value = "isActive", required = false) Boolean isActive,
            @RequestParam(value = "search", required = false) String search,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "50") int limit
    ) {
        return ResponseEntity.ok(userAndSessionService.listUsers(isActive, search, cursor, limit));
    }

    @PostMapping("/users")
    public ResponseEntity<IamUserView> createUser(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CreateUserRequest body
    ) {
        IdempotentResult<IamUserView> result = userAndSessionService.createUser(body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @PatchMapping("/users/{id}")
    public ResponseEntity<IamUserView> updateUser(
            @PathVariable("id") UUID id,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) UpdateUserRequest body
    ) {
        IdempotentResult<IamUserView> result = userAndSessionService.updateUser(id, body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @PostMapping("/users/{id}/reset-password")
    public ResponseEntity<PasswordChangeResultView> resetUserPassword(
            @PathVariable("id") UUID id,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) AdminResetPasswordRequest body
    ) {
        IdempotentResult<PasswordChangeResultView> result =
                userAndSessionService.adminResetUserPassword(id, body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/memberships")
    public ResponseEntity<CursorPageResponse<IamMembershipView>> listMemberships(
            @RequestParam(value = "userId", required = false) UUID userId,
            @RequestParam(value = "companyId", required = false) UUID companyId,
            @RequestParam(value = "scope", required = false) String scope,
            @RequestParam(value = "isActive", required = false) Boolean isActive,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "50") int limit
    ) {
        return ResponseEntity.ok(
                userAndSessionService.listMemberships(userId, companyId, scope, isActive, cursor, limit)
        );
    }

    @PostMapping("/memberships")
    public ResponseEntity<IamMembershipView> createMembership(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CreateMembershipRequest body
    ) {
        IdempotentResult<IamMembershipView> result = userAndSessionService.createMembership(body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @PatchMapping("/memberships/{id}")
    public ResponseEntity<IamMembershipView> updateMembership(
            @PathVariable("id") UUID id,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) UpdateMembershipRequest body
    ) {
        IdempotentResult<IamMembershipView> result = userAndSessionService.updateMembership(id, body, idempotencyKey);
        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    @GetMapping("/sessions")
    public ResponseEntity<CursorPageResponse<UserSessionView>> listSessions(
            @RequestParam(value = "userId", required = false) UUID userId,
            @RequestParam(value = "activeOnly", defaultValue = "false") Boolean activeOnly,
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", defaultValue = "50") int limit,
            HttpServletRequest request
    ) {
        UUID currentSessionId = currentSessionId(request);
        return ResponseEntity.ok(
                userAndSessionService.listTenantSessions(userId, activeOnly, currentSessionId, cursor, limit)
        );
    }

    @PostMapping("/sessions/{id}/revoke")
    public ResponseEntity<SessionRevokeResultView> revokeSession(
            @PathVariable("id") UUID id,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            HttpServletRequest request,
            HttpServletResponse response
    ) {
        UUID currentSessionId = currentSessionId(request);
        IdempotentResult<SessionRevokeResultView> result =
                userAndSessionService.revokeTenantSession(id, currentSessionId, idempotencyKey);

        if (result.body() != null && result.body().wasCurrentSession()) {
            clearSessionCookie(request, response);
        }

        return ResponseEntity.status(result.status())
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(result.body());
    }

    private void clearSessionCookie(HttpServletRequest request, HttpServletResponse response) {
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

    private static UUID currentSessionId(HttpServletRequest request) {
        Object attr = request.getAttribute(ClarezaAuthenticationFilter.CURRENT_SESSION_ID_ATTR);
        return attr instanceof UUID uuid ? uuid : null;
    }
}
