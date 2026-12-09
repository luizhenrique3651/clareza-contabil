import type { ReconciliationContextKey } from "./types";

function contextTuple(ctx: ReconciliationContextKey) {
  return [ctx.tenantId, ctx.companyId, ctx.branchId ?? null] as const;
}

export const reconciliationKeys = {
  all: ["reconciliation"] as const,
  scope: (ctx: ReconciliationContextKey) => ["reconciliation", ...contextTuple(ctx)] as const,
  bankAccounts: (ctx: ReconciliationContextKey, cursor?: string | null) =>
    [...reconciliationKeys.scope(ctx), "bank-accounts", { cursor: cursor ?? null }] as const,
  statementImports: (
    ctx: ReconciliationContextKey,
    filter: { bankAccountId?: string; cursor?: string | null },
  ) =>
    [
      ...reconciliationKeys.scope(ctx),
      "statement-imports",
      { bankAccountId: filter.bankAccountId || null, cursor: filter.cursor || null },
    ] as const,
  bankTransactions: (
    ctx: ReconciliationContextKey,
    filter: { bankAccountId?: string; status?: string; cursor?: string | null },
  ) =>
    [
      ...reconciliationKeys.scope(ctx),
      "bank-transactions",
      {
        bankAccountId: filter.bankAccountId || null,
        status: filter.status || null,
        cursor: filter.cursor || null,
      },
    ] as const,
  reconciliations: (
    ctx: ReconciliationContextKey,
    filter: { bankAccountId?: string; status?: string; cursor?: string | null },
  ) =>
    [
      ...reconciliationKeys.scope(ctx),
      "reconciliations",
      {
        bankAccountId: filter.bankAccountId || null,
        status: filter.status || null,
        cursor: filter.cursor || null,
      },
    ] as const,
};
