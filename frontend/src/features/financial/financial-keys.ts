import type { FinancialContextKey, FinancialRecordsFilter } from "./types";

function contextTuple(ctx: FinancialContextKey) {
  return [ctx.tenantId, ctx.companyId, ctx.branchId ?? null] as const;
}

export const financialKeys = {
  all: ["financial"] as const,
  scope: (ctx: FinancialContextKey) => ["financial", ...contextTuple(ctx)] as const,
  summary: (ctx: FinancialContextKey) => [...financialKeys.scope(ctx), "summary"] as const,
  records: (ctx: FinancialContextKey, filter: FinancialRecordsFilter) =>
    [
      ...financialKeys.scope(ctx),
      "records",
      {
        type: filter.type || null,
        status: filter.status || null,
        cursor: filter.cursor || null,
        limit: filter.limit ?? 25,
      },
    ] as const,
  recordDetail: (ctx: FinancialContextKey, recordId: string) =>
    [...financialKeys.scope(ctx), "record-detail", recordId] as const,
  events: (ctx: FinancialContextKey, recordId?: string | null, cursor?: string | null) =>
    [
      ...financialKeys.scope(ctx),
      "events",
      { financialRecordId: recordId ?? null, cursor: cursor ?? null },
    ] as const,
  parties: (ctx: FinancialContextKey, role?: string) =>
    [...financialKeys.scope(ctx), "parties", { role: role ?? null }] as const,
  categories: (ctx: FinancialContextKey, kind?: string) =>
    [...financialKeys.scope(ctx), "categories", { kind: kind ?? null }] as const,
  costCenters: (ctx: FinancialContextKey) =>
    [...financialKeys.scope(ctx), "cost-centers"] as const,
  financialAccounts: (ctx: FinancialContextKey) =>
    [...financialKeys.scope(ctx), "financial-accounts"] as const,
};
