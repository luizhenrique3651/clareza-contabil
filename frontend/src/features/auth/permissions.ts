/**
 * Espelha estritamente as regras de equivalência de permissões de
 * `AuthenticatedTenantContext.java` para controle visual (Zero-Trust: a autorização
 * definitiva é sempre revalidada pelo backend).
 */
const PERMISSION_EQUIVALENTS: Record<string, readonly string[]> = {
  "context.read": ["companies.view", "financial.view"],
  "company.read": ["companies.view"],
  "branch.read": ["companies.view", "financial.view"],
  "catalog.read": ["financial.view", "financial.manage"],
  "catalog.write": ["financial.manage"],
  "payables.view": ["financial.read"],
  "receivables.view": ["financial.read"],
  "bank.read": ["financial.view"],
  "bank.write": ["financial.manage"],
  "reconciliation.read": ["financial.view", "bank.read"],
  "reconciliation.write": ["financial.manage", "bank.write"],
  "accounting.read": ["accounting.view", "accounting.manage"],
  "accounting.write": ["accounting.manage"],
  "accounting.periods.manage": ["accounting.manage"],
  "audit.read": ["audit.view"],
};

export function hasPermission(permissions: readonly string[], permission: string): boolean {
  if (permissions.includes(permission)) {
    return true;
  }
  if (permission === "financial.read") {
    return (
      permissions.includes("financial.view") ||
      permissions.includes("financial.manage") ||
      (permissions.includes("payables.view") && permissions.includes("receivables.view"))
    );
  }
  if (
    permission === "financial.write" ||
    permission === "financial.settle" ||
    permission === "financial.cancel"
  ) {
    return (
      permissions.includes("financial.manage") ||
      (permissions.includes("payables.manage") && permissions.includes("receivables.manage"))
    );
  }
  const equivalents = PERMISSION_EQUIVALENTS[permission];
  if (equivalents) {
    return equivalents.some((eq) => permissions.includes(eq));
  }
  return false;
}

export function canReadPayables(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "payables.view") || hasPermission(permissions, "financial.read");
}

export function canReadReceivables(permissions: readonly string[]): boolean {
  return (
    hasPermission(permissions, "receivables.view") || hasPermission(permissions, "financial.read")
  );
}

export function canReadAnyFinancial(permissions: readonly string[]): boolean {
  return canReadPayables(permissions) || canReadReceivables(permissions);
}

export function canWritePayables(permissions: readonly string[]): boolean {
  return (
    hasPermission(permissions, "payables.manage") || hasPermission(permissions, "financial.write")
  );
}

export function canWriteReceivables(permissions: readonly string[]): boolean {
  return (
    hasPermission(permissions, "receivables.manage") || hasPermission(permissions, "financial.write")
  );
}

export function canWriteAnyFinancial(permissions: readonly string[]): boolean {
  return canWritePayables(permissions) || canWriteReceivables(permissions);
}

export function canSettleAnyFinancial(permissions: readonly string[]): boolean {
  return (
    hasPermission(permissions, "payables.manage") ||
    hasPermission(permissions, "receivables.manage") ||
    hasPermission(permissions, "financial.settle")
  );
}

export function canCancelAnyFinancial(permissions: readonly string[]): boolean {
  return (
    hasPermission(permissions, "payables.manage") ||
    hasPermission(permissions, "receivables.manage") ||
    hasPermission(permissions, "financial.cancel")
  );
}

export function canReadCatalogs(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "catalog.read");
}

export function canWriteCatalogs(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "catalog.write");
}

export function canWriteRecordType(
  permissions: readonly string[],
  recordType: "PAYABLE" | "RECEIVABLE",
): boolean {
  return recordType === "PAYABLE" ? canWritePayables(permissions) : canWriteReceivables(permissions);
}

export function canSettleRecordType(
  permissions: readonly string[],
  recordType: "PAYABLE" | "RECEIVABLE",
): boolean {
  return recordType === "PAYABLE"
    ? hasPermission(permissions, "payables.manage") || hasPermission(permissions, "financial.settle")
    : hasPermission(permissions, "receivables.manage") ||
        hasPermission(permissions, "financial.settle");
}

export function canReadAccounting(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "accounting.read");
}

export function canWriteAccounting(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "accounting.write");
}

export function canManageAccountingPeriods(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "accounting.periods.manage");
}

export function canManageCompanyCatalogs(activeContext: {
  companyId: string;
  tenantWideAccess: boolean;
  allowedCompanyIds: readonly string[];
}): boolean {
  return (
    activeContext.tenantWideAccess ||
    activeContext.allowedCompanyIds.includes(activeContext.companyId)
  );
}

export function canManageIam(
  permissions: readonly string[],
  activeContext: {
    companyId: string;
    tenantWideAccess: boolean;
    allowedCompanyIds: readonly string[];
  },
): boolean {
  return (
    canManageCompanyCatalogs(activeContext) &&
    (hasPermission(permissions, "users.manage") ||
      hasPermission(permissions, "companies.manage") ||
      hasPermission(permissions, "permissions.manage"))
  );
}

export function canManageTenantCompanies(
  permissions: readonly string[],
  activeContext: {
    tenantWideAccess: boolean;
  },
): boolean {
  return (
    activeContext.tenantWideAccess &&
    (hasPermission(permissions, "users.manage") || hasPermission(permissions, "companies.manage"))
  );
}

export function canViewCompanies(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "company.read") || hasPermission(permissions, "users.manage");
}

export function canCancelRecordType(
  permissions: readonly string[],
  recordType: "PAYABLE" | "RECEIVABLE",
): boolean {
  return recordType === "PAYABLE"
    ? hasPermission(permissions, "payables.manage") || hasPermission(permissions, "financial.cancel")
    : hasPermission(permissions, "receivables.manage") ||
        hasPermission(permissions, "financial.cancel");
}
