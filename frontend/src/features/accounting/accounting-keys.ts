import type { AccountingContextKey } from "./types";

function contextTuple(ctx: AccountingContextKey) {
  return [ctx.tenantId, ctx.companyId, ctx.branchId ?? null] as const;
}

export const accountingKeys = {
  all: ["accounting"] as const,
  scope: (ctx: AccountingContextKey) => ["accounting", ...contextTuple(ctx)] as const,
  accounts: (
    ctx: AccountingContextKey,
    filter: { accountType?: string; isPosting?: boolean; cursor?: string | null },
  ) =>
    [
      ...accountingKeys.scope(ctx),
      "accounts",
      {
        accountType: filter.accountType || null,
        isPosting: filter.isPosting ?? null,
        cursor: filter.cursor || null,
      },
    ] as const,
  entries: (
    ctx: AccountingContextKey,
    filter: { status?: string; fromDate?: string; toDate?: string; cursor?: string | null },
  ) =>
    [
      ...accountingKeys.scope(ctx),
      "entries",
      {
        status: filter.status || null,
        fromDate: filter.fromDate || null,
        toDate: filter.toDate || null,
        cursor: filter.cursor || null,
      },
    ] as const,
  periods: (ctx: AccountingContextKey, filter: { year?: number; status?: string }) =>
    [
      ...accountingKeys.scope(ctx),
      "periods",
      { year: filter.year ?? null, status: filter.status || null },
    ] as const,
  postingSettings: (ctx: AccountingContextKey) =>
    [...accountingKeys.scope(ctx), "posting-settings"] as const,
  trialBalance: (
    ctx: AccountingContextKey,
    filter: { fromDate: string; toDate: string; includeZeroBalance: boolean },
  ) => [...accountingKeys.scope(ctx), "reports", "trial-balance", filter] as const,
  generalLedger: (
    ctx: AccountingContextKey,
    filter: { accountId: string; fromDate: string; toDate: string; cursor?: string | null },
  ) =>
    [
      ...accountingKeys.scope(ctx),
      "reports",
      "general-ledger",
      {
        accountId: filter.accountId,
        fromDate: filter.fromDate,
        toDate: filter.toDate,
        cursor: filter.cursor || null,
      },
    ] as const,
  dre: (ctx: AccountingContextKey, filter: { fromDate: string; toDate: string }) =>
    [...accountingKeys.scope(ctx), "reports", "dre", filter] as const,
};
