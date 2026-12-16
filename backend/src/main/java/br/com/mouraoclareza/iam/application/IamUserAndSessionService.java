package br.com.mouraoclareza.iam.application;

import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.PageInfo;
import br.com.mouraoclareza.iam.domain.IamAdminModels.AdminResetPasswordRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.ChangeOwnPasswordRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.CreateMembershipRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.CreateUserRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamMembershipView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamUserView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.InitialMembershipRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.PasswordChangeResultView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.SessionRevokeResultView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UpdateMembershipRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UpdateUserRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UserSessionView;
import br.com.mouraoclareza.iam.domain.IamPasswordPolicy;
import br.com.mouraoclareza.iam.domain.RolePermissionsCatalog;
import br.com.mouraoclareza.shared.audit.AuditTrailService;
import br.com.mouraoclareza.shared.exception.AuthorizationException;
import br.com.mouraoclareza.shared.exception.ClarezaException;
import br.com.mouraoclareza.shared.exception.DomainValidationException;
import br.com.mouraoclareza.shared.exception.ResourceConflictException;
import br.com.mouraoclareza.shared.exception.ResourceNotFoundException;
import br.com.mouraoclareza.shared.exception.ValidationErrorItem;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.IdempotentResult;
import br.com.mouraoclareza.shared.idempotency.IdempotencyExecutor.ResponseEnvelope;
import br.com.mouraoclareza.shared.pagination.BoundCursorCodec;
import br.com.mouraoclareza.shared.pagination.BoundCursorCodec.CursorScope;
import br.com.mouraoclareza.shared.security.AuthenticatedTenantContext;
import br.com.mouraoclareza.shared.security.RlsTransactionExecutor;
import br.com.mouraoclareza.shared.security.TenantContextHolder;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Serviço de administração de Usuários, Memberships, Troca/Reset de Senha e Sessões (CLZ-027 / ADR-009).
 */
@Service
public class IamUserAndSessionService {

    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 200;
    private static final int MAX_EMAIL_LENGTH = 254;
    private static final int MAX_SEARCH_LENGTH = 100;
    private static final Set<String> ALLOWED_EXPLANATION_LEVELS = Set.of("ESSENTIAL", "MANAGERIAL", "TECHNICAL");
    private static final Set<String> ALLOWED_SCOPES = Set.of("TENANT", "COMPANY", "BRANCH");
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private static final BCryptPasswordEncoder PASSWORD_ENCODER = new BCryptPasswordEncoder();

    private final RlsTransactionExecutor rlsTransactionExecutor;
    private final JdbcTemplate jdbcTemplate;
    private final IdempotencyExecutor idempotencyExecutor;
    private final AuditTrailService auditTrailService;
    private final Clock clock;

    public IamUserAndSessionService(
            RlsTransactionExecutor rlsTransactionExecutor,
            JdbcTemplate jdbcTemplate,
            IdempotencyExecutor idempotencyExecutor,
            AuditTrailService auditTrailService,
            Clock clock
    ) {
        this.rlsTransactionExecutor = Objects.requireNonNull(rlsTransactionExecutor);
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate);
        this.idempotencyExecutor = Objects.requireNonNull(idempotencyExecutor);
        this.auditTrailService = Objects.requireNonNull(auditTrailService);
        this.clock = Objects.requireNonNull(clock);
    }

    public CursorPageResponse<IamUserView> listUsers(
            Boolean isActiveFilter,
            String rawSearch,
            String cursor,
            int rawLimit
    ) {
        AuthenticatedTenantContext ctx = requireCompanyManageUsers();
        String search = trimSearch(rawSearch);
        int limit = normalizeLimit(rawLimit);

        Map<String, Object> filters = new LinkedHashMap<>();
        if (isActiveFilter != null) {
            filters.put("isActive", isActiveFilter);
        }
        if (search != null) {
            filters.put("search", search);
        }
        CursorScope scope = new CursorScope(
                "iam.users",
                ctx.tenantId(),
                ctx.activeCompanyId(),
                ctx.activeBranchId(),
                "display_name:ASC,id:ASC",
                filters
        );
        Map<String, Object> decoded = BoundCursorCodec.decodeCursor(cursor, scope);
        String cursorDisplayName = decoded == null ? null : String.valueOf(decoded.get("displayName"));
        UUID cursorId = decoded == null ? null : UUID.fromString(String.valueOf(decoded.get("id")));

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () -> {
            StringBuilder sql = new StringBuilder("""
                    SELECT id, tenant_id, email, display_name, explanation_level,
                           locale, is_active, last_login_at, created_at, updated_at
                      FROM users
                     WHERE tenant_id = ?
                    """);
            List<Object> params = new ArrayList<>();
            params.add(ctx.tenantId());
            if (isActiveFilter != null) {
                sql.append(" AND is_active = ? ");
                params.add(isActiveFilter);
            }
            if (search != null) {
                sql.append(" AND (lower(display_name) LIKE ? ESCAPE '\\' OR lower(email) LIKE ? ESCAPE '\\') ");
                String escaped = search.toLowerCase(Locale.ROOT)
                        .replace("\\", "\\\\")
                        .replace("%", "\\%")
                        .replace("_", "\\_");
                String like = "%" + escaped + "%";
                params.add(like);
                params.add(like);
            }
            if (cursorDisplayName != null && cursorId != null) {
                sql.append(" AND (display_name, id) > (?, ?) ");
                params.add(cursorDisplayName);
                params.add(cursorId);
            }
            sql.append(" ORDER BY display_name ASC, id ASC LIMIT ? ");
            params.add(limit + 1);

            List<IamUserView> rows = jdbcTemplate.query(sql.toString(), this::mapUserRow, params.toArray());
            boolean hasNext = rows.size() > limit;
            List<IamUserView> items = hasNext ? rows.subList(0, limit) : rows;
            String nextCursor = null;
            if (hasNext && !items.isEmpty()) {
                IamUserView last = items.getLast();
                nextCursor = BoundCursorCodec.encodeCursor(
                        scope,
                        Map.of("displayName", last.displayName(), "id", last.id().toString())
                );
            }
            return new CursorPageResponse<>(items, new PageInfo(limit, hasNext, nextCursor));
        });
    }

    public IdempotentResult<IamUserView> createUser(CreateUserRequest request, String idempotencyKey) {
        AuthenticatedTenantContext ctx = requireTenantWideManageUsers();
        if (request == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "Corpo obrigatório.")));
        }

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.user.create", idempotencyKey, request, IamUserView.class, () -> {
                    String email = validateAndNormalizeEmail(request.email());
                    String displayName = requireTrimmed(request.displayName(), "displayName", 160);
                    IamPasswordPolicy.validateNewPassword(request.password(), "password");
                    String explanationLevel = normalizeExplanationLevel(request.explanationLevel());
                    String locale = normalizeLocale(request.locale());
                    String passwordHash = PASSWORD_ENCODER.encode(request.password());
                    UUID userId = UUID.randomUUID();

                    IamUserView created;
                    try {
                        created = jdbcTemplate.queryForObject(
                                """
                                INSERT INTO users (
                                    id, tenant_id, email, display_name, password_hash,
                                    explanation_level, locale, is_active
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, true)
                                RETURNING id, tenant_id, email, display_name, explanation_level,
                                          locale, is_active, last_login_at, created_at, updated_at
                                """,
                                this::mapUserRow,
                                userId, ctx.tenantId(), email, displayName, passwordHash, explanationLevel, locale
                        );
                    } catch (DuplicateKeyException ex) {
                        throw new ResourceConflictException("USER_EMAIL_CONFLICT", "Já existe usuário cadastrado com este e-mail no tenant.");
                    }

                    IamMembershipView initialCreated = null;
                    if (request.initialMembership() != null) {
                        InitialMembershipRequest m = request.initialMembership();
                        if (m.roleId() == null) {
                            throw new DomainValidationException(List.of(
                                    new ValidationErrorItem("initialMembership.roleId", "REQUIRED", "roleId é obrigatório.")
                            ));
                        }
                        initialCreated = createMembershipInternal(
                                ctx,
                                userId,
                                m.roleId(),
                                m.scope(),
                                m.companyId(),
                                m.branchId(),
                                m.startsAt(),
                                m.endsAt(),
                                false
                        );
                    }

                    auditTrailService.recordAuditLogWithRedactedFields(
                            "CREATE", "user", userId, null, null, created, List.of("password_hash")
                    );
                    if (initialCreated != null) {
                        UUID auditBranchId = Objects.equals(initialCreated.companyId(), ctx.activeCompanyId())
                                ? initialCreated.branchId()
                                : null;
                        auditTrailService.recordAuditLog(
                                "CREATE", "membership", initialCreated.id(), auditBranchId, null, initialCreated
                        );
                    }
                    return new ResponseEnvelope<>(201, created);
                })
        );
    }

    public IdempotentResult<IamUserView> updateUser(UUID userId, UpdateUserRequest request, String idempotencyKey) {
        AuthenticatedTenantContext ctx = requireTenantWideManageUsers();
        if (userId == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("id", "REQUIRED", "ID do usuário é obrigatório.")));
        }
        if (request == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "Corpo obrigatório.")));
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("userId", userId);
        payload.put("request", request);

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.user.update", idempotencyKey, payload, IamUserView.class, () -> {
                    acquireTenantAdminGuardLock(ctx.tenantId());

                    List<IamUserView> existing = jdbcTemplate.query(
                            """
                            SELECT id, tenant_id, email, display_name, explanation_level,
                                   locale, is_active, last_login_at, created_at, updated_at
                              FROM users
                             WHERE tenant_id = ? AND id = ?
                            """,
                            this::mapUserRow,
                            ctx.tenantId(),
                            userId
                    );
                    if (existing.isEmpty()) {
                        throw new ResourceNotFoundException("USER_NOT_FOUND", "Usuário não encontrado.");
                    }
                    IamUserView before = existing.getFirst();

                    String displayName = request.displayName() != null
                            ? requireTrimmed(request.displayName(), "displayName", 160)
                            : before.displayName();
                    String email = request.email() != null
                            ? validateAndNormalizeEmail(request.email())
                            : before.email();
                    String explanationLevel = request.explanationLevel() != null
                            ? normalizeExplanationLevel(request.explanationLevel())
                            : before.explanationLevel();
                    String locale = request.locale() != null
                            ? normalizeLocale(request.locale())
                            : before.locale();
                    boolean isActive = request.isActive() != null ? request.isActive() : before.isActive();

                    if (!isActive && userId.equals(ctx.userId())) {
                        throw new ResourceConflictException(
                                "SELF_DEACTIVATION_FORBIDDEN",
                                "Não é permitido desativar o próprio usuário."
                        );
                    }

                    if (before.isActive() && !isActive && isActiveTenantAdmin(ctx.tenantId(), userId)) {
                        if (!hasOtherActiveTenantAdmin(ctx.tenantId(), userId)) {
                            throw new ResourceConflictException(
                                    "LAST_ADMIN_PROTECTED",
                                    "Não é possível desativar o último administrador ativo do tenant."
                            );
                        }
                    }

                    IamUserView updated;
                    try {
                        updated = jdbcTemplate.queryForObject(
                                """
                                UPDATE users
                                   SET display_name = ?,
                                       email = ?,
                                       explanation_level = ?,
                                       locale = ?,
                                       is_active = ?,
                                       deleted_at = CASE WHEN ? THEN NULL ELSE deleted_at END
                                 WHERE tenant_id = ? AND id = ?
                                RETURNING id, tenant_id, email, display_name, explanation_level,
                                          locale, is_active, last_login_at, created_at, updated_at
                                """,
                                this::mapUserRow,
                                displayName, email, explanationLevel, locale, isActive, isActive,
                                ctx.tenantId(), userId
                        );
                    } catch (DuplicateKeyException ex) {
                        throw new ResourceConflictException("USER_EMAIL_CONFLICT", "Já existe usuário cadastrado com este e-mail no tenant.");
                    } catch (DataAccessException ex) {
                        throw translateGuardException(ex);
                    }

                    if (before.isActive() && !updated.isActive()) {
                        jdbcTemplate.update(
                                """
                                UPDATE user_sessions
                                   SET revoked_at = now()
                                 WHERE tenant_id = ? AND user_id = ? AND revoked_at IS NULL
                                """,
                                ctx.tenantId(),
                                userId
                        );
                    }

                    auditTrailService.recordAuditLog("UPDATE", "user", userId, null, before, updated);
                    return new ResponseEnvelope<>(200, updated);
                })
        );
    }

    public IdempotentResult<PasswordChangeResultView> adminResetUserPassword(
            UUID targetUserId,
            AdminResetPasswordRequest request,
            String idempotencyKey
    ) {
        AuthenticatedTenantContext ctx = requireTenantWideManageUsers();
        if (targetUserId == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("id", "REQUIRED", "ID do usuário é obrigatório.")));
        }
        if (request == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "Corpo obrigatório.")));
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("targetUserId", targetUserId);
        payload.put("request", request);

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.user.reset_password", idempotencyKey, payload, PasswordChangeResultView.class, () -> {
                    if (targetUserId.equals(ctx.userId())) {
                        throw new ResourceConflictException(
                                "USE_SELF_PASSWORD_CHANGE",
                                "Utilize POST /api/v1/me/password para alterar a própria senha."
                        );
                    }
                    IamPasswordPolicy.validateNewPassword(request.newPassword(), "newPassword");

                    List<UUID> found = jdbcTemplate.query(
                            "SELECT id FROM users WHERE tenant_id = ? AND id = ?",
                            (rs, rowNum) -> rs.getObject("id", UUID.class),
                            ctx.tenantId(),
                            targetUserId
                    );
                    if (found.isEmpty()) {
                        throw new ResourceNotFoundException("USER_NOT_FOUND", "Usuário não encontrado.");
                    }

                    String encoded = PASSWORD_ENCODER.encode(request.newPassword());
                    jdbcTemplate.update(
                            "UPDATE users SET password_hash = ? WHERE tenant_id = ? AND id = ?",
                            encoded, ctx.tenantId(), targetUserId
                    );
                    int revoked = jdbcTemplate.update(
                            "UPDATE user_sessions SET revoked_at = now() WHERE tenant_id = ? AND user_id = ? AND revoked_at IS NULL",
                            ctx.tenantId(), targetUserId
                    );

                    PasswordChangeResultView result = new PasswordChangeResultView(true, revoked);
                    auditTrailService.recordAuditLogWithRedactedFields(
                            "ADMIN_RESET_PASSWORD",
                            "user",
                            targetUserId,
                            null,
                            null,
                            result,
                            List.of("password_hash")
                    );
                    return new ResponseEnvelope<>(200, result);
                })
        );
    }

    public IdempotentResult<PasswordChangeResultView> changeOwnPassword(
            ChangeOwnPasswordRequest request,
            UUID currentSessionId,
            String idempotencyKey
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.getRequiredContext();
        if (request == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "Corpo obrigatório.")));
        }

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.me.password.change", idempotencyKey, request, PasswordChangeResultView.class, () -> {
                    if (request.currentPassword() == null || request.currentPassword().isBlank()) {
                        throw new DomainValidationException(List.of(
                                new ValidationErrorItem("currentPassword", "REQUIRED", "Senha atual é obrigatória.")
                        ));
                    }
                    if (request.currentPassword().length() > 128) {
                        throw new DomainValidationException(List.of(
                                new ValidationErrorItem("currentPassword", "MAX_LENGTH", "Senha atual excede o tamanho máximo.")
                        ));
                    }
                    IamPasswordPolicy.validateNewPassword(request.newPassword(), "newPassword");

                    String currentHash = jdbcTemplate.queryForObject(
                            "SELECT password_hash FROM users WHERE tenant_id = ? AND id = ?",
                            String.class,
                            ctx.tenantId(),
                            ctx.userId()
                    );
                    if (currentHash == null || !isBcryptHash(currentHash)
                            || !PASSWORD_ENCODER.matches(request.currentPassword(), currentHash)) {
                        throw new ClarezaException(401, "INVALID_CREDENTIALS", "Senha atual incorreta.");
                    }

                    if (request.newPassword().equals(request.currentPassword())) {
                        throw new ClarezaException(
                                422,
                                "PASSWORD_SAME_AS_CURRENT",
                                "A nova senha deve ser diferente da senha atual.",
                                List.of(new ValidationErrorItem("newPassword", "PASSWORD_SAME_AS_CURRENT", "A nova senha deve ser diferente da senha atual."))
                        );
                    }

                    String encoded = PASSWORD_ENCODER.encode(request.newPassword());
                    jdbcTemplate.update(
                            "UPDATE users SET password_hash = ? WHERE tenant_id = ? AND id = ?",
                            encoded, ctx.tenantId(), ctx.userId()
                    );

                    int revoked;
                    if (currentSessionId != null) {
                        revoked = jdbcTemplate.update(
                                """
                                UPDATE user_sessions
                                   SET revoked_at = now()
                                 WHERE tenant_id = ?
                                   AND user_id = ?
                                   AND id <> ?
                                   AND revoked_at IS NULL
                                """,
                                ctx.tenantId(), ctx.userId(), currentSessionId
                        );
                    } else {
                        revoked = jdbcTemplate.update(
                                """
                                UPDATE user_sessions
                                   SET revoked_at = now()
                                 WHERE tenant_id = ?
                                   AND user_id = ?
                                   AND revoked_at IS NULL
                                """,
                                ctx.tenantId(), ctx.userId()
                        );
                    }

                    PasswordChangeResultView result = new PasswordChangeResultView(true, revoked);
                    auditTrailService.recordAuthAuditLog(
                            ctx.tenantId(),
                            ctx.userId(),
                            currentSessionId,
                            "SELF_PASSWORD_CHANGE",
                            "user",
                            ctx.userId(),
                            result,
                            List.of("password_hash"),
                            null,
                            null,
                            ctx.requestId()
                    );
                    return new ResponseEnvelope<>(200, result);
                })
        );
    }

    public CursorPageResponse<IamMembershipView> listMemberships(
            UUID userIdFilter,
            UUID companyIdFilter,
            String rawScope,
            Boolean isActiveFilter,
            String cursor,
            int rawLimit
    ) {
        AuthenticatedTenantContext ctx = requireCompanyManageUsers();
        String scopeFilter = rawScope == null || rawScope.isBlank() ? null : requireScope(rawScope);
        int limit = normalizeLimit(rawLimit);

        Map<String, Object> filters = new LinkedHashMap<>();
        if (userIdFilter != null) {
            filters.put("userId", userIdFilter.toString());
        }
        if (companyIdFilter != null) {
            filters.put("companyId", companyIdFilter.toString());
        }
        if (scopeFilter != null) {
            filters.put("scope", scopeFilter);
        }
        if (isActiveFilter != null) {
            filters.put("isActive", isActiveFilter);
        }
        CursorScope cursorScope = new CursorScope(
                "iam.memberships",
                ctx.tenantId(),
                ctx.activeCompanyId(),
                ctx.activeBranchId(),
                "created_at:DESC,id:DESC",
                filters
        );
        Map<String, Object> decoded = BoundCursorCodec.decodeCursor(cursor, cursorScope);
        OffsetDateTime cursorCreatedAt = decoded == null ? null : OffsetDateTime.parse(String.valueOf(decoded.get("createdAt")));
        UUID cursorId = decoded == null ? null : UUID.fromString(String.valueOf(decoded.get("id")));

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () -> {
            StringBuilder sql = new StringBuilder("""
                    SELECT m.id, m.tenant_id, m.user_id, u.email AS user_email, u.display_name AS user_display_name,
                           m.role_id, r.code AS role_code, r.name AS role_name,
                           m.scope::text AS scope, m.company_id, c.legal_name AS company_name,
                           m.branch_id, b.name AS branch_name, m.is_active,
                           m.starts_at, m.ends_at, m.created_at, m.updated_at
                      FROM memberships m
                      JOIN users u
                        ON u.tenant_id = m.tenant_id
                       AND u.id = m.user_id
                      JOIN roles r
                        ON r.tenant_id = m.tenant_id
                       AND r.id = m.role_id
                      LEFT JOIN companies c
                        ON c.tenant_id = m.tenant_id
                       AND c.id = m.company_id
                      LEFT JOIN branches b
                        ON b.tenant_id = m.tenant_id
                       AND b.company_id = m.company_id
                       AND b.id = m.branch_id
                     WHERE m.tenant_id = ?
                    """);
            List<Object> params = new ArrayList<>();
            params.add(ctx.tenantId());
            if (userIdFilter != null) {
                sql.append(" AND m.user_id = ? ");
                params.add(userIdFilter);
            }
            if (companyIdFilter != null) {
                sql.append(" AND m.company_id = ? ");
                params.add(companyIdFilter);
            }
            if (scopeFilter != null) {
                sql.append(" AND m.scope = ?::membership_scope ");
                params.add(scopeFilter);
            }
            if (isActiveFilter != null) {
                sql.append(" AND m.is_active = ? ");
                params.add(isActiveFilter);
            }
            if (cursorCreatedAt != null && cursorId != null) {
                sql.append(" AND (m.created_at, m.id) < (?, ?) ");
                params.add(Timestamp.from(cursorCreatedAt.toInstant()));
                params.add(cursorId);
            }
            sql.append(" ORDER BY m.created_at DESC, m.id DESC LIMIT ? ");
            params.add(limit + 1);

            List<IamMembershipView> rows = jdbcTemplate.query(sql.toString(), this::mapMembershipRow, params.toArray());
            boolean hasNext = rows.size() > limit;
            List<IamMembershipView> items = hasNext ? rows.subList(0, limit) : rows;
            String nextCursor = null;
            if (hasNext && !items.isEmpty()) {
                IamMembershipView last = items.getLast();
                nextCursor = BoundCursorCodec.encodeCursor(
                        cursorScope,
                        Map.of("createdAt", last.createdAt().toString(), "id", last.id().toString())
                );
            }
            return new CursorPageResponse<>(items, new PageInfo(limit, hasNext, nextCursor));
        });
    }

    public IdempotentResult<IamMembershipView> createMembership(CreateMembershipRequest request, String idempotencyKey) {
        AuthenticatedTenantContext ctx = requireCompanyManageUsers();
        if (request == null || request.userId() == null || request.roleId() == null || request.scope() == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "userId, roleId e scope são obrigatórios.")));
        }

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.membership.create", idempotencyKey, request, IamMembershipView.class, () -> {
                    acquireTenantAdminGuardLock(ctx.tenantId());
                    IamMembershipView created = createMembershipInternal(
                            ctx,
                            request.userId(),
                            request.roleId(),
                            request.scope(),
                            request.companyId(),
                            request.branchId(),
                            request.startsAt(),
                            request.endsAt(),
                            true
                    );
                    UUID auditBranchId = Objects.equals(created.companyId(), ctx.activeCompanyId()) ? created.branchId() : null;
                    auditTrailService.recordAuditLog("CREATE", "membership", created.id(), auditBranchId, null, created);
                    return new ResponseEnvelope<>(201, created);
                })
        );
    }

    public IdempotentResult<IamMembershipView> updateMembership(
            UUID membershipId,
            UpdateMembershipRequest request,
            String idempotencyKey
    ) {
        AuthenticatedTenantContext ctx = requireCompanyManageUsers();
        if (membershipId == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("id", "REQUIRED", "ID da membership é obrigatório.")));
        }
        if (request == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "Corpo obrigatório.")));
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("membershipId", membershipId);
        payload.put("request", request);

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.membership.update", idempotencyKey, payload, IamMembershipView.class, () -> {
                    acquireTenantAdminGuardLock(ctx.tenantId());

                    IamMembershipView before = fetchMembershipById(ctx.tenantId(), membershipId);
                    if (before == null) {
                        throw new ResourceNotFoundException("MEMBERSHIP_NOT_FOUND", "Vínculo não encontrado.");
                    }

                    // Anti-escalonamento sobre o vínculo existente
                    if (!ctx.tenantWideAccess()) {
                        if ("TENANT".equals(before.scope())) {
                            throw new AuthorizationException(
                                    "PRIVILEGE_ESCALATION_FORBIDDEN",
                                    "Operador de empresa não pode alterar vínculo de nível TENANT."
                            );
                        }
                        if (before.companyId() == null || !ctx.allowedCompanyIds().contains(before.companyId())) {
                            throw new AuthorizationException(
                                    "TENANT_ISOLATION_VIOLATION",
                                    "Sem acesso à empresa deste vínculo."
                            );
                        }
                    }
                    Set<String> beforeEffective = loadRoleEffectivePermissions(ctx.tenantId(), before.roleId());
                    if (!ctx.permissions().containsAll(beforeEffective)) {
                        throw new AuthorizationException(
                                "PRIVILEGE_ESCALATION_FORBIDDEN",
                                "Não é permitido alterar vínculo cujo papel excede suas permissões."
                        );
                    }

                    UUID newRoleId = request.roleId() != null ? request.roleId() : before.roleId();
                    String newScope = request.scope() != null ? requireScope(request.scope()) : before.scope();
                    UUID newCompanyId = request.scope() != null && "TENANT".equals(newScope)
                            ? null
                            : (request.companyId() != null ? request.companyId() : before.companyId());
                    UUID newBranchId = request.scope() != null && !"BRANCH".equals(newScope)
                            ? null
                            : (request.branchId() != null ? request.branchId() : before.branchId());
                    boolean newIsActive = request.isActive() != null ? request.isActive() : before.isActive();
                    OffsetDateTime newStartsAt = request.startsAt() != null ? request.startsAt() : before.startsAt();
                    OffsetDateTime newEndsAt = request.endsAt() != null ? request.endsAt() : before.endsAt();

                    validateMembershipShapeAndAntiEscalation(
                            ctx, newRoleId, newScope, newCompanyId, newBranchId, newStartsAt, newEndsAt
                    );

                    OffsetDateTime now = OffsetDateTime.now(clock);
                    boolean wasEffectiveTenantAdmin = isEffectiveTenantAdminMembership(
                            before.scope(), before.isActive(), before.startsAt(), before.endsAt(), beforeEffective, now
                    );
                    Set<String> newEffective = loadRoleEffectivePermissions(ctx.tenantId(), newRoleId);
                    boolean stillEffectiveTenantAdmin = isEffectiveTenantAdminMembership(
                            newScope, newIsActive, newStartsAt, newEndsAt, newEffective, now
                    );
                    if (wasEffectiveTenantAdmin && !stillEffectiveTenantAdmin) {
                        boolean userIsActive = Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                                "SELECT (is_active AND deleted_at IS NULL) FROM users WHERE tenant_id = ? AND id = ?",
                                Boolean.class,
                                ctx.tenantId(),
                                before.userId()
                        ));
                        if (userIsActive && !hasOtherActiveTenantAdminMembership(ctx.tenantId(), membershipId)) {
                            throw new ResourceConflictException(
                                    "LAST_ADMIN_PROTECTED",
                                    "Não é possível revogar ou rebaixar o último vínculo administrador ativo do tenant."
                            );
                        }
                    }

                    try {
                        jdbcTemplate.update(
                                """
                                UPDATE memberships
                                   SET role_id = ?,
                                       scope = ?::membership_scope,
                                       company_id = ?,
                                       branch_id = ?,
                                       is_active = ?,
                                       starts_at = ?,
                                       ends_at = ?
                                 WHERE tenant_id = ? AND id = ?
                                """,
                                newRoleId,
                                newScope,
                                newCompanyId,
                                newBranchId,
                                newIsActive,
                                newStartsAt == null ? null : Timestamp.from(newStartsAt.toInstant()),
                                newEndsAt == null ? null : Timestamp.from(newEndsAt.toInstant()),
                                ctx.tenantId(),
                                membershipId
                        );
                    } catch (DuplicateKeyException ex) {
                        throw new ResourceConflictException("MEMBERSHIP_CONFLICT", "Já existe vínculo ativo equivalente para este usuário.");
                    } catch (DataAccessException ex) {
                        throw translateGuardException(ex);
                    }

                    IamMembershipView updated = fetchMembershipById(ctx.tenantId(), membershipId);
                    UUID auditBranchId = Objects.equals(updated.companyId(), ctx.activeCompanyId()) ? updated.branchId() : null;
                    auditTrailService.recordAuditLog("UPDATE", "membership", membershipId, auditBranchId, before, updated);
                    return new ResponseEnvelope<>(200, updated);
                })
        );
    }

    public CursorPageResponse<UserSessionView> listOwnSessions(
            Boolean activeOnly,
            UUID currentSessionId,
            String cursor,
            int rawLimit
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.getRequiredContext();
        return listSessionsInternal(ctx, ctx.userId(), activeOnly, currentSessionId, cursor, rawLimit, "me.sessions");
    }

    public CursorPageResponse<UserSessionView> listTenantSessions(
            UUID userIdFilter,
            Boolean activeOnly,
            UUID currentSessionId,
            String cursor,
            int rawLimit
    ) {
        AuthenticatedTenantContext ctx = requireTenantWideManageUsers();
        return listSessionsInternal(ctx, userIdFilter, activeOnly, currentSessionId, cursor, rawLimit, "iam.sessions");
    }

    public IdempotentResult<SessionRevokeResultView> revokeOwnSession(
            UUID sessionId,
            UUID currentSessionId,
            String idempotencyKey
    ) {
        AuthenticatedTenantContext ctx = TenantContextHolder.getRequiredContext();
        if (sessionId == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("id", "REQUIRED", "ID da sessão é obrigatório.")));
        }

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "iam.me.session.revoke",
                        idempotencyKey,
                        Map.of("sessionId", sessionId),
                        SessionRevokeResultView.class,
                        () -> revokeSessionInternal(ctx, sessionId, true, currentSessionId)
                )
        );
    }

    public IdempotentResult<SessionRevokeResultView> revokeTenantSession(
            UUID sessionId,
            UUID currentSessionId,
            String idempotencyKey
    ) {
        AuthenticatedTenantContext ctx = requireTenantWideManageUsers();
        if (sessionId == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("id", "REQUIRED", "ID da sessão é obrigatório.")));
        }

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute(
                        "iam.session.revoke",
                        idempotencyKey,
                        Map.of("sessionId", sessionId),
                        SessionRevokeResultView.class,
                        () -> revokeSessionInternal(ctx, sessionId, false, currentSessionId)
                )
        );
    }

    private CursorPageResponse<UserSessionView> listSessionsInternal(
            AuthenticatedTenantContext ctx,
            UUID userIdFilter,
            Boolean activeOnly,
            UUID currentSessionId,
            String cursor,
            int rawLimit,
            String resourceName
    ) {
        boolean onlyActive = Boolean.TRUE.equals(activeOnly);
        int limit = normalizeLimit(rawLimit);

        Map<String, Object> filters = new LinkedHashMap<>();
        if (userIdFilter != null) {
            filters.put("userId", userIdFilter.toString());
        }
        filters.put("activeOnly", onlyActive);

        CursorScope scope = new CursorScope(
                resourceName,
                ctx.tenantId(),
                ctx.activeCompanyId(),
                ctx.activeBranchId(),
                "created_at:DESC,id:DESC",
                filters
        );
        Map<String, Object> decoded = BoundCursorCodec.decodeCursor(cursor, scope);
        OffsetDateTime cursorCreatedAt = decoded == null ? null : OffsetDateTime.parse(String.valueOf(decoded.get("createdAt")));
        UUID cursorId = decoded == null ? null : UUID.fromString(String.valueOf(decoded.get("id")));
        OffsetDateTime now = OffsetDateTime.now(clock);

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () -> {
            StringBuilder sql = new StringBuilder("""
                    SELECT s.id, s.tenant_id, s.user_id, u.email AS user_email, u.display_name AS user_display_name,
                           s.authentication_source, s.user_agent, s.created_at, s.expires_at, s.revoked_at
                      FROM user_sessions s
                      LEFT JOIN users u
                        ON u.tenant_id = s.tenant_id
                       AND u.id = s.user_id
                     WHERE s.tenant_id = ?
                    """);
            List<Object> params = new ArrayList<>();
            params.add(ctx.tenantId());
            if (userIdFilter != null) {
                sql.append(" AND s.user_id = ? ");
                params.add(userIdFilter);
            }
            if (onlyActive) {
                sql.append(" AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP ");
            }
            if (cursorCreatedAt != null && cursorId != null) {
                sql.append(" AND (s.created_at, s.id) < (?, ?) ");
                params.add(Timestamp.from(cursorCreatedAt.toInstant()));
                params.add(cursorId);
            }
            sql.append(" ORDER BY s.created_at DESC, s.id DESC LIMIT ? ");
            params.add(limit + 1);

            List<UserSessionView> rows = jdbcTemplate.query(
                    sql.toString(),
                    (rs, rowNum) -> mapSessionRow(rs, currentSessionId, now),
                    params.toArray()
            );
            boolean hasNext = rows.size() > limit;
            List<UserSessionView> items = hasNext ? rows.subList(0, limit) : rows;
            String nextCursor = null;
            if (hasNext && !items.isEmpty()) {
                UserSessionView last = items.getLast();
                nextCursor = BoundCursorCodec.encodeCursor(
                        scope,
                        Map.of("createdAt", last.createdAt().toString(), "id", last.id().toString())
                );
            }
            return new CursorPageResponse<>(items, new PageInfo(limit, hasNext, nextCursor));
        });
    }

    private ResponseEnvelope<SessionRevokeResultView> revokeSessionInternal(
            AuthenticatedTenantContext ctx,
            UUID sessionId,
            boolean ownOnly,
            UUID currentSessionId
    ) {
        StringBuilder selectSql = new StringBuilder("""
                SELECT id, user_id, revoked_at
                  FROM user_sessions
                 WHERE tenant_id = ? AND id = ?
                """);
        List<Object> params = new ArrayList<>();
        params.add(ctx.tenantId());
        params.add(sessionId);
        if (ownOnly) {
            selectSql.append(" AND user_id = ? ");
            params.add(ctx.userId());
        }

        List<SessionTargetRow> rows = jdbcTemplate.query(
                selectSql.toString(),
                (rs, rowNum) -> new SessionTargetRow(
                        rs.getObject("id", UUID.class),
                        rs.getObject("user_id", UUID.class),
                        toOffsetDateTime(rs.getTimestamp("revoked_at"))
                ),
                params.toArray()
        );
        if (rows.isEmpty()) {
            throw new ResourceNotFoundException("SESSION_NOT_FOUND", "Sessão não encontrada.");
        }
        SessionTargetRow target = rows.getFirst();
        if (target.revokedAt() != null) {
            throw new ResourceConflictException("SESSION_ALREADY_REVOKED", "Esta sessão já foi revogada.");
        }

        List<Timestamp> revokedTimestamps = jdbcTemplate.query(
                """
                UPDATE user_sessions
                   SET revoked_at = now()
                 WHERE tenant_id = ? AND id = ? AND revoked_at IS NULL
                RETURNING revoked_at
                """,
                (rs, rowNum) -> rs.getTimestamp("revoked_at"),
                ctx.tenantId(),
                sessionId
        );
        if (revokedTimestamps.isEmpty()) {
            throw new ResourceConflictException("SESSION_ALREADY_REVOKED", "Esta sessão já foi revogada.");
        }
        OffsetDateTime revokedAt = toOffsetDateTime(revokedTimestamps.getFirst());

        boolean wasCurrent = currentSessionId != null && currentSessionId.equals(sessionId);
        SessionRevokeResultView result = new SessionRevokeResultView(
                sessionId,
                target.userId(),
                true,
                revokedAt,
                wasCurrent
        );
        if (ownOnly) {
            auditTrailService.recordAuthAuditLog(
                    ctx.tenantId(),
                    ctx.userId(),
                    currentSessionId,
                    "REVOKE",
                    "user_session",
                    sessionId,
                    result,
                    List.of(),
                    null,
                    null,
                    ctx.requestId()
            );
        } else {
            auditTrailService.recordAuditLog("REVOKE", "user_session", sessionId, null, null, result);
        }
        return new ResponseEnvelope<>(200, result);
    }

    private IamMembershipView createMembershipInternal(
            AuthenticatedTenantContext ctx,
            UUID userId,
            UUID roleId,
            String rawScope,
            UUID companyId,
            UUID branchId,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt,
            boolean checkUserVisibilityUnderRls
    ) {
        if (checkUserVisibilityUnderRls) {
            List<UUID> visibleUsers = jdbcTemplate.query(
                    "SELECT id FROM users WHERE id = ?",
                    (rs, rowNum) -> rs.getObject("id", UUID.class),
                    userId
            );
            if (visibleUsers.isEmpty()) {
                throw new ResourceNotFoundException("USER_NOT_FOUND", "Usuário não encontrado no escopo autorizado.");
            }
        }

        String scope = requireScope(rawScope);
        validateMembershipShapeAndAntiEscalation(ctx, roleId, scope, companyId, branchId, startsAt, endsAt);

        UUID membershipId = UUID.randomUUID();
        try {
            jdbcTemplate.update(
                    """
                    INSERT INTO memberships (
                        id, tenant_id, user_id, role_id, scope, company_id, branch_id,
                        is_active, starts_at, ends_at
                    ) VALUES (?, ?, ?, ?, ?::membership_scope, ?, ?, true, ?, ?)
                    """,
                    membershipId,
                    ctx.tenantId(),
                    userId,
                    roleId,
                    scope,
                    companyId,
                    branchId,
                    startsAt == null ? null : Timestamp.from(startsAt.toInstant()),
                    endsAt == null ? null : Timestamp.from(endsAt.toInstant())
            );
        } catch (DuplicateKeyException ex) {
            throw new ResourceConflictException("MEMBERSHIP_CONFLICT", "Já existe vínculo ativo equivalente para este usuário.");
        }
        return fetchMembershipById(ctx.tenantId(), membershipId);
    }

    private void validateMembershipShapeAndAntiEscalation(
            AuthenticatedTenantContext ctx,
            UUID roleId,
            String scope,
            UUID companyId,
            UUID branchId,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt
    ) {
        if ("TENANT".equals(scope)) {
            if (companyId != null || branchId != null) {
                throw new DomainValidationException(List.of(
                        new ValidationErrorItem("scope", "INVALID_MEMBERSHIP_SHAPE", "Vínculo TENANT não aceita companyId nem branchId.")
                ));
            }
        } else if ("COMPANY".equals(scope)) {
            if (companyId == null || branchId != null) {
                throw new DomainValidationException(List.of(
                        new ValidationErrorItem("scope", "INVALID_MEMBERSHIP_SHAPE", "Vínculo COMPANY exige companyId e proíbe branchId.")
                ));
            }
        } else if ("BRANCH".equals(scope)) {
            if (companyId == null || branchId == null) {
                throw new DomainValidationException(List.of(
                        new ValidationErrorItem("scope", "INVALID_MEMBERSHIP_SHAPE", "Vínculo BRANCH exige companyId e branchId.")
                ));
            }
        }

        if (startsAt != null && endsAt != null && !endsAt.isAfter(startsAt)) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("endsAt", "INVALID_DATE_RANGE", "endsAt deve ser posterior a startsAt.")
            ));
        }

        if (!ctx.tenantWideAccess()) {
            if ("TENANT".equals(scope)) {
                throw new AuthorizationException(
                        "PRIVILEGE_ESCALATION_FORBIDDEN",
                        "Operador de empresa não pode conceder vínculo de nível TENANT."
                );
            }
            if (!ctx.allowedCompanyIds().contains(companyId)) {
                throw new AuthorizationException(
                        "TENANT_ISOLATION_VIOLATION",
                        "Sem acesso administrativo para conceder vínculo nesta empresa."
                );
            }
        }

        Set<String> targetEffective = loadRoleEffectivePermissions(ctx.tenantId(), roleId);
        if (!ctx.permissions().containsAll(targetEffective)) {
            throw new AuthorizationException(
                    "PRIVILEGE_ESCALATION_FORBIDDEN",
                    "Não é permitido atribuir papel com permissões superiores às do operador."
            );
        }

        if (companyId != null) {
            List<UUID> companyIds = jdbcTemplate.query(
                    "SELECT id FROM companies WHERE tenant_id = ? AND id = ?",
                    (rs, rowNum) -> rs.getObject("id", UUID.class),
                    ctx.tenantId(), companyId
            );
            if (companyIds.isEmpty()) {
                throw new ResourceNotFoundException("COMPANY_NOT_FOUND", "Empresa não encontrada.");
            }
        }

        if (branchId != null) {
            List<String> branchStatuses = jdbcTemplate.query(
                    """
                    SELECT status::text
                      FROM branches
                     WHERE tenant_id = ? AND company_id = ? AND id = ? AND deleted_at IS NULL
                    """,
                    (rs, rowNum) -> rs.getString(1),
                    ctx.tenantId(), companyId, branchId
            );
            if (branchStatuses.isEmpty()) {
                throw new ResourceNotFoundException("BRANCH_NOT_FOUND", "Filial não encontrada para a empresa informada.");
            }
            if (!"ACTIVE".equals(branchStatuses.getFirst())) {
                throw new DomainValidationException(List.of(
                        new ValidationErrorItem("branchId", "BRANCH_INACTIVE", "Filial selecionada não está ativa.")
                ));
            }
        }
    }

    private Set<String> loadRoleEffectivePermissions(UUID tenantId, UUID roleId) {
        List<UUID> roleExists = jdbcTemplate.query(
                "SELECT id FROM roles WHERE tenant_id = ? AND id = ?",
                (rs, rowNum) -> rs.getObject("id", UUID.class),
                tenantId, roleId
        );
        if (roleExists.isEmpty()) {
            throw new ResourceNotFoundException("ROLE_NOT_FOUND", "Papel não encontrado.");
        }
        List<String> rawPerms = jdbcTemplate.query(
                """
                SELECT p.code
                  FROM role_permissions rp
                  JOIN permissions p
                    ON p.tenant_id = rp.tenant_id
                   AND p.id = rp.permission_id
                 WHERE rp.tenant_id = ? AND rp.role_id = ?
                """,
                (rs, rowNum) -> rs.getString("code"),
                tenantId, roleId
        );
        return RolePermissionsCatalog.expandEffectivePermissions(rawPerms);
    }

    private IamMembershipView fetchMembershipById(UUID tenantId, UUID membershipId) {
        List<IamMembershipView> list = jdbcTemplate.query(
                """
                SELECT m.id, m.tenant_id, m.user_id, u.email AS user_email, u.display_name AS user_display_name,
                       m.role_id, r.code AS role_code, r.name AS role_name,
                       m.scope::text AS scope, m.company_id, c.legal_name AS company_name,
                       m.branch_id, b.name AS branch_name, m.is_active,
                       m.starts_at, m.ends_at, m.created_at, m.updated_at
                  FROM memberships m
                  JOIN users u
                    ON u.tenant_id = m.tenant_id
                   AND u.id = m.user_id
                  JOIN roles r
                    ON r.tenant_id = m.tenant_id
                   AND r.id = m.role_id
                  LEFT JOIN companies c
                    ON c.tenant_id = m.tenant_id
                   AND c.id = m.company_id
                  LEFT JOIN branches b
                    ON b.tenant_id = m.tenant_id
                   AND b.company_id = m.company_id
                   AND b.id = m.branch_id
                 WHERE m.tenant_id = ? AND m.id = ?
                """,
                this::mapMembershipRow,
                tenantId, membershipId
        );
        return list.isEmpty() ? null : list.getFirst();
    }

    private boolean isActiveTenantAdmin(UUID tenantId, UUID userId) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                """
                SELECT EXISTS (
                  SELECT 1
                    FROM memberships m
                    JOIN role_permissions rp
                      ON rp.tenant_id = m.tenant_id
                     AND rp.role_id = m.role_id
                    JOIN permissions p
                      ON p.tenant_id = rp.tenant_id
                     AND p.id = rp.permission_id
                   WHERE m.tenant_id = ?
                     AND m.user_id = ?
                     AND m.scope = 'TENANT'::membership_scope
                     AND m.is_active = true
                     AND (m.starts_at IS NULL OR m.starts_at <= CURRENT_TIMESTAMP)
                     AND (m.ends_at IS NULL OR m.ends_at > CURRENT_TIMESTAMP)
                     AND p.code = 'users.manage'
                )
                """,
                Boolean.class,
                tenantId, userId
        ));
    }

    private boolean hasOtherActiveTenantAdmin(UUID tenantId, UUID excludedUserId) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                """
                SELECT EXISTS (
                  SELECT 1
                    FROM users u
                    JOIN memberships m
                      ON m.tenant_id = u.tenant_id
                     AND m.user_id = u.id
                    JOIN role_permissions rp
                      ON rp.tenant_id = m.tenant_id
                     AND rp.role_id = m.role_id
                    JOIN permissions p
                      ON p.tenant_id = rp.tenant_id
                     AND p.id = rp.permission_id
                   WHERE u.tenant_id = ?
                     AND u.id <> ?
                     AND u.is_active = true
                     AND u.deleted_at IS NULL
                     AND m.scope = 'TENANT'::membership_scope
                     AND m.is_active = true
                     AND (m.starts_at IS NULL OR m.starts_at <= CURRENT_TIMESTAMP)
                     AND (m.ends_at IS NULL OR m.ends_at > CURRENT_TIMESTAMP)
                     AND p.code = 'users.manage'
                )
                """,
                Boolean.class,
                tenantId, excludedUserId
        ));
    }

    private boolean hasOtherActiveTenantAdminMembership(UUID tenantId, UUID excludedMembershipId) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                """
                SELECT EXISTS (
                  SELECT 1
                    FROM memberships m
                    JOIN users u
                      ON u.tenant_id = m.tenant_id
                     AND u.id = m.user_id
                    JOIN role_permissions rp
                      ON rp.tenant_id = m.tenant_id
                     AND rp.role_id = m.role_id
                    JOIN permissions p
                      ON p.tenant_id = rp.tenant_id
                     AND p.id = rp.permission_id
                   WHERE m.tenant_id = ?
                     AND m.id <> ?
                     AND u.is_active = true
                     AND u.deleted_at IS NULL
                     AND m.scope = 'TENANT'::membership_scope
                     AND m.is_active = true
                     AND (m.starts_at IS NULL OR m.starts_at <= CURRENT_TIMESTAMP)
                     AND (m.ends_at IS NULL OR m.ends_at > CURRENT_TIMESTAMP)
                     AND p.code = 'users.manage'
                )
                """,
                Boolean.class,
                tenantId, excludedMembershipId
        ));
    }

    private static boolean isEffectiveTenantAdminMembership(
            String scope,
            boolean isActive,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt,
            Set<String> effectivePerms,
            OffsetDateTime now
    ) {
        if (!"TENANT".equals(scope) || !isActive) {
            return false;
        }
        if (startsAt != null && startsAt.isAfter(now)) {
            return false;
        }
        if (endsAt != null && !endsAt.isAfter(now)) {
            return false;
        }
        return effectivePerms.contains("users.manage");
    }

    private RuntimeException translateGuardException(DataAccessException ex) {
        String msg = ex.getMessage();
        if (msg != null) {
            if (msg.contains("cannot deactivate last active tenant user administrator")
                    || msg.contains("cannot revoke last active tenant user administrator membership")) {
                return new ResourceConflictException("LAST_ADMIN_PROTECTED", "Último administrador ativo do tenant protegido.");
            }
            if (msg.contains("cannot deactivate or archive itself")) {
                return new ResourceConflictException("SELF_DEACTIVATION_FORBIDDEN", "Não é permitido desativar o próprio usuário.");
            }
        }
        return ex;
    }

    private void acquireTenantAdminGuardLock(UUID tenantId) {
        jdbcTemplate.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtextextended('iam_admin_guard:' || ?, 0))::text",
                String.class,
                tenantId.toString()
        );
    }

    private AuthenticatedTenantContext requireCompanyManageUsers() {
        TenantContextHolder.requireCompanyScope();
        return TenantContextHolder.requirePermission("users.manage");
    }

    private AuthenticatedTenantContext requireTenantWideManageUsers() {
        AuthenticatedTenantContext ctx = TenantContextHolder.requirePermission("users.manage");
        if (!ctx.tenantWideAccess()) {
            throw new AuthorizationException("FORBIDDEN", "Operação exige acesso administrativo em nível de tenant.");
        }
        return ctx;
    }

    private IamUserView mapUserRow(ResultSet rs, int rowNum) throws SQLException {
        return new IamUserView(
                rs.getObject("id", UUID.class),
                rs.getObject("tenant_id", UUID.class),
                rs.getString("email"),
                rs.getString("display_name"),
                rs.getString("explanation_level"),
                rs.getString("locale"),
                rs.getBoolean("is_active"),
                toOffsetDateTime(rs.getTimestamp("last_login_at")),
                toOffsetDateTime(rs.getTimestamp("created_at")),
                toOffsetDateTime(rs.getTimestamp("updated_at"))
        );
    }

    private IamMembershipView mapMembershipRow(ResultSet rs, int rowNum) throws SQLException {
        return new IamMembershipView(
                rs.getObject("id", UUID.class),
                rs.getObject("tenant_id", UUID.class),
                rs.getObject("user_id", UUID.class),
                rs.getString("user_email"),
                rs.getString("user_display_name"),
                rs.getObject("role_id", UUID.class),
                rs.getString("role_code"),
                rs.getString("role_name"),
                rs.getString("scope"),
                rs.getObject("company_id", UUID.class),
                rs.getString("company_name"),
                rs.getObject("branch_id", UUID.class),
                rs.getString("branch_name"),
                rs.getBoolean("is_active"),
                toOffsetDateTime(rs.getTimestamp("starts_at")),
                toOffsetDateTime(rs.getTimestamp("ends_at")),
                toOffsetDateTime(rs.getTimestamp("created_at")),
                toOffsetDateTime(rs.getTimestamp("updated_at"))
        );
    }

    private UserSessionView mapSessionRow(ResultSet rs, UUID currentSessionId, OffsetDateTime now) throws SQLException {
        UUID id = rs.getObject("id", UUID.class);
        OffsetDateTime createdAt = toOffsetDateTime(rs.getTimestamp("created_at"));
        OffsetDateTime expiresAt = toOffsetDateTime(rs.getTimestamp("expires_at"));
        OffsetDateTime revokedAt = toOffsetDateTime(rs.getTimestamp("revoked_at"));
        String status;
        if (revokedAt != null) {
            status = "REVOKED";
        } else if (expiresAt != null && !expiresAt.isAfter(now)) {
            status = "EXPIRED";
        } else {
            status = "ACTIVE";
        }
        boolean isCurrent = currentSessionId != null && currentSessionId.equals(id);

        return new UserSessionView(
                id,
                rs.getObject("tenant_id", UUID.class),
                rs.getObject("user_id", UUID.class),
                rs.getString("user_email"),
                rs.getString("user_display_name"),
                rs.getString("authentication_source"),
                rs.getString("user_agent"),
                isCurrent,
                status,
                createdAt,
                expiresAt,
                revokedAt
        );
    }

    private static OffsetDateTime toOffsetDateTime(Timestamp ts) {
        return ts == null ? null : ts.toInstant().atOffset(ZoneOffset.UTC);
    }

    private static boolean isBcryptHash(String hash) {
        return hash.startsWith("$2a$") || hash.startsWith("$2b$") || hash.startsWith("$2y$");
    }

    private static int normalizeLimit(int rawLimit) {
        if (rawLimit <= 0) {
            return DEFAULT_LIMIT;
        }
        return Math.min(rawLimit, MAX_LIMIT);
    }

    private static String trimSearch(String rawSearch) {
        if (rawSearch == null) {
            return null;
        }
        String trimmed = rawSearch.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        if (trimmed.length() > MAX_SEARCH_LENGTH) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("search", "MAX_LENGTH", "Filtro de busca deve ter no máximo 100 caracteres.")
            ));
        }
        return trimmed;
    }

    private static String validateAndNormalizeEmail(String rawEmail) {
        String trimmed = rawEmail == null ? "" : rawEmail.trim();
        if (trimmed.isEmpty()) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("email", "REQUIRED", "E-mail é obrigatório.")
            ));
        }
        if (trimmed.length() > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.matcher(trimmed).matches()) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("email", "INVALID_FORMAT", "E-mail inválido.")
            ));
        }
        return trimmed.toLowerCase(Locale.ROOT);
    }

    private static String requireTrimmed(String raw, String field, int maxLength) {
        if (raw == null || raw.trim().isEmpty()) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem(field, "REQUIRED", "Campo obrigatório.")
            ));
        }
        String trimmed = raw.trim();
        if (trimmed.length() > maxLength) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem(field, "MAX_LENGTH", "Campo excede o tamanho máximo de " + maxLength + " caracteres.")
            ));
        }
        return trimmed;
    }

    private static String normalizeExplanationLevel(String raw) {
        String level = (raw == null || raw.isBlank()) ? "ESSENTIAL" : raw.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_EXPLANATION_LEVELS.contains(level)) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("explanationLevel", "INVALID_ENUM", "Nível de explicação inválido.")
            ));
        }
        return level;
    }

    private static String normalizeLocale(String raw) {
        if (raw == null || raw.isBlank()) {
            return "pt-BR";
        }
        return requireTrimmed(raw, "locale", 16);
    }

    private static String requireScope(String rawScope) {
        if (rawScope == null || rawScope.isBlank()) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("scope", "REQUIRED", "Escopo é obrigatório.")
            ));
        }
        String normalized = rawScope.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_SCOPES.contains(normalized)) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("scope", "INVALID_SCOPE", "Escopo deve ser TENANT, COMPANY ou BRANCH.")
            ));
        }
        return normalized;
    }

    private record SessionTargetRow(UUID id, UUID userId, OffsetDateTime revokedAt) {
    }
}
