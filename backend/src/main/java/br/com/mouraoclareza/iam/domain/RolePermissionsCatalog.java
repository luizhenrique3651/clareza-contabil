package br.com.mouraoclareza.iam.domain;

import java.util.Collection;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Catálogo canônico de permissões RBAC por papel operacional e normalizador determinístico
 * de permissões efetivas (sem escalonamento de privilégio entre AP e AR).
 */
public final class RolePermissionsCatalog {

    private static final Set<String> ALL_PERMISSIONS = Set.of(
            "context.read",
            "company.read",
            "branch.read",
            "financial.read",
            "financial.write",
            "financial.settle",
            "financial.cancel",
            "payables.view",
            "payables.manage",
            "receivables.view",
            "receivables.manage",
            "catalog.read",
            "catalog.write",
            "bank.read",
            "bank.write",
            "reconciliation.read",
            "reconciliation.write",
            "accounting.read",
            "accounting.write",
            "accounting.periods.manage",
            "users.manage",
            "permissions.manage",
            "companies.manage",
            "audit.read"
    );

    private static final Map<String, Set<String>> ROLE_MAP = Map.of(
            "OWNER", ALL_PERMISSIONS,
            "ADMIN", ALL_PERMISSIONS,
            "FINANCE_MANAGER", Set.of(
                    "context.read", "company.read", "branch.read",
                    "financial.read", "financial.write", "financial.settle", "financial.cancel",
                    "payables.view", "payables.manage", "receivables.view", "receivables.manage",
                    "catalog.read", "catalog.write",
                    "bank.read", "bank.write",
                    "reconciliation.read", "reconciliation.write",
                    "accounting.read", "audit.read"
            ),
            "ANALYST", Set.of(
                    "context.read", "company.read", "branch.read",
                    "financial.read", "financial.write", "financial.settle",
                    "payables.view", "receivables.view",
                    "catalog.read", "catalog.write",
                    "bank.read", "bank.write",
                    "reconciliation.read", "reconciliation.write"
            ),
            "ACCOUNTANT", Set.of(
                    "context.read", "company.read", "branch.read",
                    "financial.read", "payables.view", "receivables.view",
                    "catalog.read", "bank.read", "reconciliation.read",
                    "accounting.read", "accounting.write", "accounting.periods.manage", "audit.read"
            ),
            "AUDITOR", Set.of(
                    "context.read", "company.read", "branch.read",
                    "financial.read", "payables.view", "receivables.view",
                    "catalog.read", "bank.read", "reconciliation.read",
                    "accounting.read", "audit.read"
            ),
            "VIEWER", Set.of(
                    "context.read", "company.read", "branch.read",
                    "financial.read", "payables.view", "receivables.view",
                    "catalog.read", "bank.read", "reconciliation.read"
            )
    );

    private RolePermissionsCatalog() {
    }

    /**
     * Retorna o conjunto de permissões para um papel conhecido.
     * Falha fechado (retorna conjunto vazio) para papéis nulos, vazios ou desconhecidos.
     */
    public static Set<String> permissionsForRole(String roleCode) {
        if (roleCode == null || roleCode.isBlank()) {
            return Set.of();
        }
        return ROLE_MAP.getOrDefault(roleCode.trim().toUpperCase(), Set.of());
    }

    /**
     * Expande permissões brutas vindas do banco (ex.: companies.view, financial.view, payables.manage)
     * para o conjunto efetivo canônico consumido por Backend, Spring Security e Frontend React,
     * preservando estritamente a separação AP (payables.*) vs AR (receivables.*) e falhando fechado
     * quando não há permissões concedidas.
     */
    public static Set<String> expandEffectivePermissions(Collection<String> rawPermissions) {
        if (rawPermissions == null || rawPermissions.isEmpty()) {
            return Set.of();
        }

        TreeSet<String> expanded = new TreeSet<>();
        for (String raw : rawPermissions) {
            if (raw == null) {
                continue;
            }
            String perm = raw.trim();
            if (!perm.isEmpty()) {
                expanded.add(perm);
            }
        }
        if (expanded.isEmpty()) {
            return Set.of();
        }

        if (expanded.contains("companies.view")) {
            expanded.add("context.read");
            expanded.add("company.read");
            expanded.add("branch.read");
        }
        if (expanded.contains("financial.view")) {
            expanded.add("context.read");
            expanded.add("branch.read");
            expanded.add("catalog.read");
            expanded.add("bank.read");
            expanded.add("reconciliation.read");
        }
        if (expanded.contains("financial.manage")) {
            expanded.add("catalog.write");
            expanded.add("bank.write");
            expanded.add("reconciliation.write");
        }
        if (expanded.contains("bank.read")) {
            expanded.add("reconciliation.read");
        }
        if (expanded.contains("bank.write")) {
            expanded.add("reconciliation.write");
        }
        if (expanded.contains("accounting.view")) {
            expanded.add("accounting.read");
        }
        if (expanded.contains("accounting.manage")) {
            expanded.add("accounting.read");
            expanded.add("accounting.write");
            expanded.add("accounting.periods.manage");
        }
        if (expanded.contains("audit.view")) {
            expanded.add("audit.read");
        }
        if (expanded.contains("financial.read")) {
            expanded.add("payables.view");
            expanded.add("receivables.view");
        } else if (expanded.contains("payables.view") && expanded.contains("receivables.view")) {
            expanded.add("financial.read");
        }
        if (expanded.contains("payables.manage") && expanded.contains("receivables.manage")) {
            expanded.add("financial.write");
            expanded.add("financial.settle");
            expanded.add("financial.cancel");
        }

        return Collections.unmodifiableSet(expanded);
    }
}
