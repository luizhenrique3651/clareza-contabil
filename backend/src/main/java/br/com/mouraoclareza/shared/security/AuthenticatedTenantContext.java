package br.com.mouraoclareza.shared.security;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import static br.com.mouraoclareza.shared.domain.DomainIds.requireCompanyId;
import static br.com.mouraoclareza.shared.domain.DomainIds.requireTenantId;
import static br.com.mouraoclareza.shared.domain.DomainIds.requireUserId;
import static br.com.mouraoclareza.shared.domain.DomainIds.validateBranchId;

/**
 * Contexto multi-tenant imutável resolvido no servidor a partir da sessão autenticada
 * e da seleção operacional validada contra memberships ativos no banco.
 */
public record AuthenticatedTenantContext(
        UUID tenantId,
        UUID userId,
        String userEmail,
        String userName,
        String roleCode,
        boolean tenantWideAccess,
        List<UUID> allowedCompanyIds,
        List<UUID> allowedBranchIds,
        UUID activeCompanyId,
        UUID activeBranchId,
        Set<String> permissions,
        String requestId
) {
    public AuthenticatedTenantContext {
        requireTenantId(tenantId);
        requireUserId(userId);
        requireCompanyId(activeCompanyId);
        if (activeBranchId != null) {
            validateBranchId(activeBranchId);
        }
        allowedCompanyIds = allowedCompanyIds == null ? List.of() : List.copyOf(allowedCompanyIds);
        allowedBranchIds = allowedBranchIds == null ? List.of() : List.copyOf(allowedBranchIds);
        permissions = permissions == null ? Set.of() : Set.copyOf(permissions);
        requestId = (requestId == null || requestId.isBlank()) ? UUID.randomUUID().toString() : requestId;
    }

    /**
     * Equivalências estritas entre permissões canônicas e códigos legados do banco,
     * sem escalonamento de privilégio entre Contas a Pagar (payables.*) e Contas a Receber (receivables.*).
     */
    private static final Map<String, Set<String>> PERMISSION_EQUIVALENTS = Map.ofEntries(
            Map.entry("context.read", Set.of("companies.view", "financial.view")),
            Map.entry("company.read", Set.of("companies.view")),
            Map.entry("branch.read", Set.of("companies.view", "financial.view")),
            Map.entry("catalog.read", Set.of("financial.view", "financial.manage")),
            Map.entry("catalog.write", Set.of("financial.manage")),
            Map.entry("payables.view", Set.of("financial.read")),
            Map.entry("receivables.view", Set.of("financial.read")),
            Map.entry("bank.read", Set.of("financial.view")),
            Map.entry("bank.write", Set.of("financial.manage")),
            Map.entry("reconciliation.read", Set.of("financial.view", "bank.read")),
            Map.entry("reconciliation.write", Set.of("financial.manage", "bank.write")),
            Map.entry("accounting.read", Set.of("accounting.view", "accounting.manage")),
            Map.entry("accounting.write", Set.of("accounting.manage")),
            Map.entry("accounting.periods.manage", Set.of("accounting.manage")),
            Map.entry("users.manage", Set.of()),
            Map.entry("permissions.manage", Set.of()),
            Map.entry("companies.manage", Set.of()),
            Map.entry("audit.read", Set.of("audit.view"))
    );

    public boolean hasPermission(String permission) {
        Objects.requireNonNull(permission, "permission must not be null");
        if (permissions.contains(permission)) {
            return true;
        }
        if ("financial.read".equals(permission)) {
            return permissions.contains("payables.view") && permissions.contains("receivables.view");
        }
        if ("financial.write".equals(permission)
                || "financial.settle".equals(permission)
                || "financial.cancel".equals(permission)) {
            return permissions.contains("payables.manage") && permissions.contains("receivables.manage");
        }
        Set<String> equivalents = PERMISSION_EQUIVALENTS.get(permission);
        if (equivalents != null) {
            for (String eq : equivalents) {
                if (permissions.contains(eq)) {
                    return true;
                }
            }
        }
        return false;
    }

    public boolean canReadRecordType(String recordType) {
        String normalized = normalizeRecordType(recordType);
        return switch (normalized) {
            case "PAYABLE" -> hasPermission("payables.view") || hasPermission("financial.read");
            case "RECEIVABLE" -> hasPermission("receivables.view") || hasPermission("financial.read");
            default -> false;
        };
    }

    public boolean canWriteRecordType(String recordType) {
        String normalized = normalizeRecordType(recordType);
        return switch (normalized) {
            case "PAYABLE" -> hasPermission("payables.manage") || hasPermission("financial.write");
            case "RECEIVABLE" -> hasPermission("receivables.manage") || hasPermission("financial.write");
            default -> false;
        };
    }

    public boolean canSettleRecordType(String recordType) {
        String normalized = normalizeRecordType(recordType);
        return switch (normalized) {
            case "PAYABLE" -> hasPermission("payables.manage") || hasPermission("financial.settle");
            case "RECEIVABLE" -> hasPermission("receivables.manage") || hasPermission("financial.settle");
            default -> false;
        };
    }

    public boolean canCancelRecordType(String recordType) {
        String normalized = normalizeRecordType(recordType);
        return switch (normalized) {
            case "PAYABLE" -> hasPermission("payables.manage") || hasPermission("financial.cancel");
            case "RECEIVABLE" -> hasPermission("receivables.manage") || hasPermission("financial.cancel");
            default -> false;
        };
    }

    public boolean canReadAnyFinancialRecord() {
        return canReadRecordType("PAYABLE") || canReadRecordType("RECEIVABLE");
    }

    public boolean canWriteAnyFinancialRecord() {
        return canWriteRecordType("PAYABLE") || canWriteRecordType("RECEIVABLE");
    }

    public boolean canSettleAnyFinancialRecord() {
        return canSettleRecordType("PAYABLE") || canSettleRecordType("RECEIVABLE");
    }

    public boolean canCancelAnyFinancialRecord() {
        return canCancelRecordType("PAYABLE") || canCancelRecordType("RECEIVABLE");
    }

    public boolean canAccessCompany(UUID companyId) {
        if (companyId == null) {
            return false;
        }
        if (tenantWideAccess || allowedCompanyIds.contains(companyId)) {
            return true;
        }
        return companyId.equals(activeCompanyId) && !allowedBranchIds.isEmpty();
    }

    public boolean canAccessBranch(UUID branchId) {
        if (branchId == null) {
            return tenantWideAccess || allowedCompanyIds.contains(activeCompanyId);
        }
        if (tenantWideAccess || allowedCompanyIds.contains(activeCompanyId)) {
            return allowedBranchIds.isEmpty() || allowedBranchIds.contains(branchId);
        }
        return allowedBranchIds.contains(branchId);
    }

    public String companyIdsCsv() {
        return allowedCompanyIds.stream().map(UUID::toString).reduce((a, b) -> a + "," + b).orElse("");
    }

    public String branchIdsCsv() {
        return allowedBranchIds.stream().map(UUID::toString).reduce((a, b) -> a + "," + b).orElse("");
    }

    private static String normalizeRecordType(String recordType) {
        return recordType == null ? "" : recordType.trim().toUpperCase(Locale.ROOT);
    }
}
