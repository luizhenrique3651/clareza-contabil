package br.com.mouraoclareza.iam.application;

import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.CursorPageResponse;
import br.com.mouraoclareza.financial.domain.FinancialCatalogModels.PageInfo;
import br.com.mouraoclareza.iam.domain.IamAdminModels.CreateBranchRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.CreateCompanyRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamBranchView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamCompanyView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamRoleListResponse;
import br.com.mouraoclareza.iam.domain.IamAdminModels.IamRoleView;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UpdateBranchRequest;
import br.com.mouraoclareza.iam.domain.IamAdminModels.UpdateCompanyRequest;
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
import org.springframework.stereotype.Service;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.time.ZoneId;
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
 * Serviço de administração organizacional IAM (CLZ-026 / ADR-009):
 * Empresas, Filiais e Catálogo de Papéis sob RLS, idempotência e auditoria.
 */
@Service
public class IamOrganizationService {

    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 200;
    private static final Set<String> ALLOWED_STATUSES = Set.of("ACTIVE", "INACTIVE", "ARCHIVED");
    private static final Pattern COUNTRY_PATTERN = Pattern.compile("^[A-Z]{2}$");
    private static final Pattern CURRENCY_PATTERN = Pattern.compile("^[A-Z]{3}$");

    private final RlsTransactionExecutor rlsTransactionExecutor;
    private final JdbcTemplate jdbcTemplate;
    private final IdempotencyExecutor idempotencyExecutor;
    private final AuditTrailService auditTrailService;

    public IamOrganizationService(
            RlsTransactionExecutor rlsTransactionExecutor,
            JdbcTemplate jdbcTemplate,
            IdempotencyExecutor idempotencyExecutor,
            AuditTrailService auditTrailService
    ) {
        this.rlsTransactionExecutor = Objects.requireNonNull(rlsTransactionExecutor);
        this.jdbcTemplate = Objects.requireNonNull(jdbcTemplate);
        this.idempotencyExecutor = Objects.requireNonNull(idempotencyExecutor);
        this.auditTrailService = Objects.requireNonNull(auditTrailService);
    }

    public CursorPageResponse<IamCompanyView> listCompanies(String rawStatus, String cursor, int rawLimit) {
        AuthenticatedTenantContext ctx = requireAnyPermission("company.read", "users.manage");
        String status = normalizeOptionalStatus(rawStatus);
        int limit = normalizeLimit(rawLimit);

        Map<String, Object> filters = new LinkedHashMap<>();
        if (status != null) {
            filters.put("status", status);
        }
        CursorScope scope = new CursorScope(
                "iam.companies",
                ctx.tenantId(),
                ctx.activeCompanyId(),
                ctx.activeBranchId(),
                "legal_name:ASC,id:ASC",
                filters
        );
        Map<String, Object> decoded = BoundCursorCodec.decodeCursor(cursor, scope);
        String cursorLegalName = decoded == null ? null : String.valueOf(decoded.get("legalName"));
        UUID cursorId = decoded == null ? null : UUID.fromString(String.valueOf(decoded.get("id")));

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () -> {
            StringBuilder sql = new StringBuilder("""
                    SELECT id, tenant_id, legal_name, trade_name, tax_id, country_code,
                           currency_code, timezone, status::text AS status, created_at, updated_at
                      FROM companies
                     WHERE tenant_id = ?
                    """);
            List<Object> params = new ArrayList<>();
            params.add(ctx.tenantId());
            if (status != null) {
                sql.append(" AND status = ?::company_status ");
                params.add(status);
            }
            if (cursorLegalName != null && cursorId != null) {
                sql.append(" AND (legal_name, id) > (?, ?) ");
                params.add(cursorLegalName);
                params.add(cursorId);
            }
            sql.append(" ORDER BY legal_name ASC, id ASC LIMIT ? ");
            params.add(limit + 1);

            List<IamCompanyView> rows = jdbcTemplate.query(sql.toString(), this::mapCompanyRow, params.toArray());
            boolean hasNext = rows.size() > limit;
            List<IamCompanyView> items = hasNext ? rows.subList(0, limit) : rows;
            String nextCursor = null;
            if (hasNext && !items.isEmpty()) {
                IamCompanyView last = items.getLast();
                nextCursor = BoundCursorCodec.encodeCursor(
                        scope,
                        Map.of("legalName", last.legalName(), "id", last.id().toString())
                );
            }
            return new CursorPageResponse<>(items, new PageInfo(limit, hasNext, nextCursor));
        });
    }

    public IdempotentResult<IamCompanyView> createCompany(CreateCompanyRequest request, String idempotencyKey) {
        AuthenticatedTenantContext ctx = requireTenantWideAnyPermission("users.manage", "companies.manage");
        if (request == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "Corpo obrigatório.")));
        }

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.company.create", idempotencyKey, request, IamCompanyView.class, () -> {
                    String legalName = requireTrimmed(request.legalName(), "legalName", 180);
                    String tradeName = trimOptional(request.tradeName(), "tradeName", 180);
                    String taxId = requireTrimmed(request.taxId(), "taxId", 24);
                    String countryCode = normalizeCountryCode(request.countryCode());
                    String currencyCode = normalizeCurrencyCode(request.currencyCode());
                    String timezone = validateTimezone(request.timezone() == null ? "America/Manaus" : request.timezone());

                    UUID companyId = UUID.randomUUID();
                    try {
                        IamCompanyView created = jdbcTemplate.queryForObject(
                                """
                                INSERT INTO companies (
                                    id, tenant_id, legal_name, trade_name, tax_id,
                                    country_code, currency_code, timezone, status
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE'::company_status)
                                RETURNING id, tenant_id, legal_name, trade_name, tax_id,
                                          country_code, currency_code, timezone, status::text AS status,
                                          created_at, updated_at
                                """,
                                this::mapCompanyRow,
                                companyId, ctx.tenantId(), legalName, tradeName, taxId,
                                countryCode, currencyCode, timezone
                        );
                        auditTrailService.recordAuditLog("CREATE", "company", companyId, null, null, created);
                        return new ResponseEnvelope<>(201, created);
                    } catch (DuplicateKeyException ex) {
                        throw new ResourceConflictException("COMPANY_TAX_ID_CONFLICT", "Já existe empresa cadastrada com este CNPJ/documento.");
                    }
                })
        );
    }

    public IdempotentResult<IamCompanyView> updateCompany(UUID companyId, UpdateCompanyRequest request, String idempotencyKey) {
        AuthenticatedTenantContext ctx = requireTenantWideAnyPermission("users.manage", "companies.manage");
        if (companyId == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("id", "REQUIRED", "ID da empresa é obrigatório.")));
        }
        if (request == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "Corpo obrigatório.")));
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("companyId", companyId);
        payload.put("request", request);

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.company.update", idempotencyKey, payload, IamCompanyView.class, () -> {
                    acquireTenantAdminGuardLock(ctx.tenantId());

                    List<IamCompanyView> existing = jdbcTemplate.query(
                            """
                            SELECT id, tenant_id, legal_name, trade_name, tax_id, country_code,
                                   currency_code, timezone, status::text AS status, created_at, updated_at
                              FROM companies
                             WHERE tenant_id = ? AND id = ?
                            """,
                            this::mapCompanyRow,
                            ctx.tenantId(),
                            companyId
                    );
                    if (existing.isEmpty()) {
                        throw new ResourceNotFoundException("COMPANY_NOT_FOUND", "Empresa não encontrada.");
                    }
                    IamCompanyView before = existing.getFirst();

                    String legalName = request.legalName() != null
                            ? requireTrimmed(request.legalName(), "legalName", 180)
                            : before.legalName();
                    String tradeName = request.tradeName() != null
                            ? trimOptional(request.tradeName(), "tradeName", 180)
                            : before.tradeName();
                    String taxId = request.taxId() != null
                            ? requireTrimmed(request.taxId(), "taxId", 24)
                            : before.taxId();
                    String timezone = request.timezone() != null
                            ? validateTimezone(request.timezone())
                            : before.timezone();
                    String status = request.status() != null
                            ? requireStatus(request.status())
                            : before.status();

                    if ("ACTIVE".equals(before.status()) && !"ACTIVE".equals(status)) {
                        Integer activeOthers = jdbcTemplate.queryForObject(
                                """
                                SELECT count(*)
                                  FROM companies
                                 WHERE tenant_id = ?
                                   AND id <> ?
                                   AND status = 'ACTIVE'::company_status
                                   AND deleted_at IS NULL
                                """,
                                Integer.class,
                                ctx.tenantId(),
                                companyId
                        );
                        if (activeOthers == null || activeOthers == 0) {
                            throw new ResourceConflictException(
                                    "LAST_ACTIVE_COMPANY_PROTECTED",
                                    "Não é possível inativar ou arquivar a última empresa ativa do tenant."
                            );
                        }
                    }

                    try {
                        IamCompanyView updated = jdbcTemplate.queryForObject(
                                """
                                UPDATE companies
                                   SET legal_name = ?,
                                       trade_name = ?,
                                       tax_id = ?,
                                       timezone = ?,
                                       status = ?::company_status,
                                       deleted_at = CASE WHEN ? = 'ARCHIVED' THEN now() ELSE NULL END
                                 WHERE tenant_id = ? AND id = ?
                                RETURNING id, tenant_id, legal_name, trade_name, tax_id,
                                          country_code, currency_code, timezone, status::text AS status,
                                          created_at, updated_at
                                """,
                                this::mapCompanyRow,
                                legalName, tradeName, taxId, timezone, status, status,
                                ctx.tenantId(), companyId
                        );
                        auditTrailService.recordAuditLog("UPDATE", "company", companyId, null, before, updated);
                        return new ResponseEnvelope<>(200, updated);
                    } catch (DuplicateKeyException ex) {
                        throw new ResourceConflictException("COMPANY_TAX_ID_CONFLICT", "Já existe empresa cadastrada com este CNPJ/documento.");
                    } catch (DataAccessException ex) {
                        if (ex.getMessage() != null && ex.getMessage().contains("last active company")) {
                            throw new ResourceConflictException(
                                    "LAST_ACTIVE_COMPANY_PROTECTED",
                                    "Não é possível inativar ou arquivar a última empresa ativa do tenant."
                            );
                        }
                        throw ex;
                    }
                })
        );
    }

    public CursorPageResponse<IamBranchView> listBranches(
            UUID rawCompanyId,
            String rawStatus,
            String cursor,
            int rawLimit
    ) {
        AuthenticatedTenantContext ctx = requireAnyPermission("branch.read", "users.manage");
        UUID targetCompanyId = rawCompanyId != null ? rawCompanyId : ctx.activeCompanyId();
        String status = normalizeOptionalStatus(rawStatus);
        int limit = normalizeLimit(rawLimit);

        Map<String, Object> filters = new LinkedHashMap<>();
        filters.put("companyId", targetCompanyId.toString());
        if (status != null) {
            filters.put("status", status);
        }
        CursorScope scope = new CursorScope(
                "iam.branches",
                ctx.tenantId(),
                ctx.activeCompanyId(),
                ctx.activeBranchId(),
                "code:ASC,id:ASC",
                filters
        );
        Map<String, Object> decoded = BoundCursorCodec.decodeCursor(cursor, scope);
        String cursorCode = decoded == null ? null : String.valueOf(decoded.get("code"));
        UUID cursorId = decoded == null ? null : UUID.fromString(String.valueOf(decoded.get("id")));

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () -> {
            StringBuilder sql = new StringBuilder("""
                    SELECT id, tenant_id, company_id, code, name, tax_id,
                           status::text AS status, created_at, updated_at
                      FROM branches
                     WHERE tenant_id = ?
                       AND company_id = ?
                    """);
            List<Object> params = new ArrayList<>();
            params.add(ctx.tenantId());
            params.add(targetCompanyId);
            if (status != null) {
                sql.append(" AND status = ?::company_status ");
                params.add(status);
            }
            if (cursorCode != null && cursorId != null) {
                sql.append(" AND (code, id) > (?, ?) ");
                params.add(cursorCode);
                params.add(cursorId);
            }
            sql.append(" ORDER BY code ASC, id ASC LIMIT ? ");
            params.add(limit + 1);

            List<IamBranchView> rows = jdbcTemplate.query(sql.toString(), this::mapBranchRow, params.toArray());
            boolean hasNext = rows.size() > limit;
            List<IamBranchView> items = hasNext ? rows.subList(0, limit) : rows;
            String nextCursor = null;
            if (hasNext && !items.isEmpty()) {
                IamBranchView last = items.getLast();
                nextCursor = BoundCursorCodec.encodeCursor(
                        scope,
                        Map.of("code", last.code(), "id", last.id().toString())
                );
            }
            return new CursorPageResponse<>(items, new PageInfo(limit, hasNext, nextCursor));
        });
    }

    public IdempotentResult<IamBranchView> createBranch(CreateBranchRequest request, String idempotencyKey) {
        AuthenticatedTenantContext ctx = requireCompanyAnyPermission("users.manage", "companies.manage");
        if (request == null || request.companyId() == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("companyId", "REQUIRED", "Empresa é obrigatória.")));
        }
        if (!ctx.tenantWideAccess() && !ctx.allowedCompanyIds().contains(request.companyId())) {
            throw new AuthorizationException("FORBIDDEN", "Sem acesso administrativo para criar filial nesta empresa.");
        }

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.branch.create", idempotencyKey, request, IamBranchView.class, () -> {
                    List<UUID> companyIds = jdbcTemplate.query(
                            "SELECT id FROM companies WHERE tenant_id = ? AND id = ?",
                            (rs, rowNum) -> rs.getObject("id", UUID.class),
                            ctx.tenantId(),
                            request.companyId()
                    );
                    if (companyIds.isEmpty()) {
                        throw new ResourceNotFoundException("COMPANY_NOT_FOUND", "Empresa não encontrada.");
                    }

                    String code = requireTrimmed(request.code(), "code", 40);
                    String name = requireTrimmed(request.name(), "name", 160);
                    String taxId = trimOptional(request.taxId(), "taxId", 24);
                    UUID branchId = UUID.randomUUID();

                    try {
                        IamBranchView created = jdbcTemplate.queryForObject(
                                """
                                INSERT INTO branches (
                                    id, tenant_id, company_id, code, name, tax_id, status
                                ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE'::company_status)
                                RETURNING id, tenant_id, company_id, code, name, tax_id,
                                          status::text AS status, created_at, updated_at
                                """,
                                this::mapBranchRow,
                                branchId, ctx.tenantId(), request.companyId(), code, name, taxId
                        );
                        UUID auditBranchId = request.companyId().equals(ctx.activeCompanyId()) ? branchId : null;
                        auditTrailService.recordAuditLog("CREATE", "branch", branchId, auditBranchId, null, created);
                        return new ResponseEnvelope<>(201, created);
                    } catch (DuplicateKeyException ex) {
                        throw new ResourceConflictException("BRANCH_CODE_CONFLICT", "Já existe filial com este código na empresa.");
                    }
                })
        );
    }

    public IdempotentResult<IamBranchView> updateBranch(UUID branchId, UpdateBranchRequest request, String idempotencyKey) {
        AuthenticatedTenantContext ctx = requireCompanyAnyPermission("users.manage", "companies.manage");
        if (branchId == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("id", "REQUIRED", "ID da filial é obrigatório.")));
        }
        if (request == null) {
            throw new DomainValidationException(List.of(new ValidationErrorItem("body", "REQUIRED", "Corpo obrigatório.")));
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("branchId", branchId);
        payload.put("request", request);

        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () ->
                idempotencyExecutor.execute("iam.branch.update", idempotencyKey, payload, IamBranchView.class, () -> {
                    List<IamBranchView> existing = jdbcTemplate.query(
                            """
                            SELECT id, tenant_id, company_id, code, name, tax_id,
                                   status::text AS status, created_at, updated_at
                              FROM branches
                             WHERE tenant_id = ? AND id = ?
                            """,
                            this::mapBranchRow,
                            ctx.tenantId(),
                            branchId
                    );
                    if (existing.isEmpty()) {
                        throw new ResourceNotFoundException("BRANCH_NOT_FOUND", "Filial não encontrada.");
                    }
                    IamBranchView before = existing.getFirst();
                    if (!ctx.tenantWideAccess() && !ctx.allowedCompanyIds().contains(before.companyId())) {
                        throw new AuthorizationException("FORBIDDEN", "Sem acesso administrativo para editar filial desta empresa.");
                    }

                    String code = request.code() != null
                            ? requireTrimmed(request.code(), "code", 40)
                            : before.code();
                    String name = request.name() != null
                            ? requireTrimmed(request.name(), "name", 160)
                            : before.name();
                    String taxId = request.taxId() != null
                            ? trimOptional(request.taxId(), "taxId", 24)
                            : before.taxId();
                    String status = request.status() != null
                            ? requireStatus(request.status())
                            : before.status();

                    try {
                        IamBranchView updated = jdbcTemplate.queryForObject(
                                """
                                UPDATE branches
                                   SET code = ?,
                                       name = ?,
                                       tax_id = ?,
                                       status = ?::company_status,
                                       deleted_at = CASE WHEN ? = 'ARCHIVED' THEN now() ELSE NULL END
                                 WHERE tenant_id = ? AND id = ?
                                RETURNING id, tenant_id, company_id, code, name, tax_id,
                                          status::text AS status, created_at, updated_at
                                """,
                                this::mapBranchRow,
                                code, name, taxId, status, status,
                                ctx.tenantId(), branchId
                        );
                        UUID auditBranchId = before.companyId().equals(ctx.activeCompanyId()) ? branchId : null;
                        auditTrailService.recordAuditLog("UPDATE", "branch", branchId, auditBranchId, before, updated);
                        return new ResponseEnvelope<>(200, updated);
                    } catch (DuplicateKeyException ex) {
                        throw new ResourceConflictException("BRANCH_CODE_CONFLICT", "Já existe filial com este código na empresa.");
                    }
                })
        );
    }

    public IamRoleListResponse listRoles() {
        AuthenticatedTenantContext ctx = requireCompanyAnyPermission("users.manage", "permissions.manage");
        return rlsTransactionExecutor.executeInTenantTransaction(ctx, () -> {
            List<IamRoleView> roles = jdbcTemplate.query(
                    """
                    SELECT r.id, r.tenant_id, r.code, r.name, r.description, r.is_system,
                           COALESCE(
                             array_agg(DISTINCT p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL),
                             ARRAY[]::text[]
                           ) AS permissions
                      FROM roles r
                      LEFT JOIN role_permissions rp
                        ON rp.tenant_id = r.tenant_id
                       AND rp.role_id = r.id
                      LEFT JOIN permissions p
                        ON p.tenant_id = rp.tenant_id
                       AND p.id = rp.permission_id
                     WHERE r.tenant_id = ?
                     GROUP BY r.id, r.tenant_id, r.code, r.name, r.description, r.is_system
                     ORDER BY r.is_system DESC, r.code ASC, r.id ASC
                    """,
                    (rs, rowNum) -> {
                        List<String> rawPerms = extractTextArray(rs.getArray("permissions"));
                        List<String> effectivePerms = RolePermissionsCatalog.expandEffectivePermissions(rawPerms)
                                .stream()
                                .sorted()
                                .toList();
                        return new IamRoleView(
                                rs.getObject("id", UUID.class),
                                rs.getObject("tenant_id", UUID.class),
                                rs.getString("code"),
                                rs.getString("name"),
                                rs.getString("description"),
                                rs.getBoolean("is_system"),
                                rawPerms,
                                effectivePerms
                        );
                    },
                    ctx.tenantId()
            );
            return new IamRoleListResponse(roles);
        });
    }

    private void acquireTenantAdminGuardLock(UUID tenantId) {
        jdbcTemplate.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtextextended('iam_admin_guard:' || ?, 0))::text",
                String.class,
                tenantId.toString()
        );
    }

    private AuthenticatedTenantContext requireAnyPermission(String permA, String permB) {
        AuthenticatedTenantContext ctx = TenantContextHolder.getRequiredContext();
        if (!ctx.hasPermission(permA) && !ctx.hasPermission(permB)) {
            throw new AuthorizationException("FORBIDDEN", "Permissão insuficiente para acessar este recurso.");
        }
        return ctx;
    }

    private AuthenticatedTenantContext requireCompanyAnyPermission(String permA, String permB) {
        AuthenticatedTenantContext ctx = TenantContextHolder.requireCompanyScope();
        if (!ctx.hasPermission(permA) && !ctx.hasPermission(permB)) {
            throw new AuthorizationException("FORBIDDEN", "Permissão insuficiente para executar esta operação.");
        }
        return ctx;
    }

    private AuthenticatedTenantContext requireTenantWideAnyPermission(String permA, String permB) {
        AuthenticatedTenantContext ctx = requireAnyPermission(permA, permB);
        if (!ctx.tenantWideAccess()) {
            throw new AuthorizationException("FORBIDDEN", "Operação exige acesso administrativo em nível de tenant.");
        }
        return ctx;
    }

    private IamCompanyView mapCompanyRow(ResultSet rs, int rowNum) throws SQLException {
        return new IamCompanyView(
                rs.getObject("id", UUID.class),
                rs.getObject("tenant_id", UUID.class),
                rs.getString("legal_name"),
                rs.getString("trade_name"),
                rs.getString("tax_id"),
                rs.getString("country_code"),
                rs.getString("currency_code"),
                rs.getString("timezone"),
                rs.getString("status"),
                toOffsetDateTime(rs.getTimestamp("created_at")),
                toOffsetDateTime(rs.getTimestamp("updated_at"))
        );
    }

    private IamBranchView mapBranchRow(ResultSet rs, int rowNum) throws SQLException {
        return new IamBranchView(
                rs.getObject("id", UUID.class),
                rs.getObject("tenant_id", UUID.class),
                rs.getObject("company_id", UUID.class),
                rs.getString("code"),
                rs.getString("name"),
                rs.getString("tax_id"),
                rs.getString("status"),
                toOffsetDateTime(rs.getTimestamp("created_at")),
                toOffsetDateTime(rs.getTimestamp("updated_at"))
        );
    }

    private static OffsetDateTime toOffsetDateTime(Timestamp ts) {
        return ts == null ? null : ts.toInstant().atOffset(ZoneOffset.UTC);
    }

    private static List<String> extractTextArray(Array sqlArray) throws SQLException {
        if (sqlArray == null) {
            return List.of();
        }
        Object raw = sqlArray.getArray();
        if (raw instanceof String[] arr) {
            return List.of(arr);
        }
        if (raw instanceof Object[] arr) {
            List<String> list = new ArrayList<>(arr.length);
            for (Object item : arr) {
                if (item != null) {
                    list.add(item.toString());
                }
            }
            return List.copyOf(list);
        }
        return List.of();
    }

    private static int normalizeLimit(int rawLimit) {
        if (rawLimit <= 0) {
            return DEFAULT_LIMIT;
        }
        return Math.min(rawLimit, MAX_LIMIT);
    }

    private static String normalizeOptionalStatus(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        return requireStatus(raw);
    }

    private static String requireStatus(String raw) {
        String normalized = raw.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_STATUSES.contains(normalized)) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("status", "INVALID_STATUS", "Status deve ser ACTIVE, INACTIVE ou ARCHIVED.")
            ));
        }
        return normalized;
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

    private static String trimOptional(String raw, String field, int maxLength) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        if (trimmed.length() > maxLength) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem(field, "MAX_LENGTH", "Campo excede o tamanho máximo de " + maxLength + " caracteres.")
            ));
        }
        return trimmed;
    }

    private static String normalizeCountryCode(String raw) {
        String code = (raw == null || raw.isBlank()) ? "BR" : raw.trim().toUpperCase(Locale.ROOT);
        if (!COUNTRY_PATTERN.matcher(code).matches()) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("countryCode", "INVALID_FORMAT", "Código do país deve seguir padrão ISO-2.")
            ));
        }
        return code;
    }

    private static String normalizeCurrencyCode(String raw) {
        String code = (raw == null || raw.isBlank()) ? "BRL" : raw.trim().toUpperCase(Locale.ROOT);
        if (!CURRENCY_PATTERN.matcher(code).matches()) {
            throw new DomainValidationException(List.of(
                    new ValidationErrorItem("currencyCode", "INVALID_FORMAT", "Código da moeda deve seguir padrão ISO-3.")
            ));
        }
        return code;
    }

    private static String validateTimezone(String raw) {
        String tz = requireTrimmed(raw, "timezone", 80);
        try {
            ZoneId.of(tz);
            return tz;
        } catch (Exception ex) {
            throw new ClarezaException(
                    422,
                    "VALIDATION_ERROR",
                    "Fuso horário IANA inválido.",
                    List.of(new ValidationErrorItem("timezone", "INVALID_TIMEZONE", "Fuso horário IANA inválido."))
            );
        }
    }
}
