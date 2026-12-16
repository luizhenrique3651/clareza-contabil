import type { IamContextKey } from "./types";

function contextTuple(ctx: IamContextKey) {
  return [ctx.tenantId, ctx.companyId, ctx.branchId ?? null] as const;
}

export const iamKeys = {
  all: ["iam"] as const,
  scope: (ctx: IamContextKey) => ["iam", ...contextTuple(ctx)] as const,
  meSessions: (ctx: IamContextKey, cursor?: string | null) =>
    [...iamKeys.scope(ctx), "me-sessions", { cursor: cursor ?? null }] as const,
  companies: (ctx: IamContextKey, cursor?: string | null) =>
    [...iamKeys.scope(ctx), "companies", { cursor: cursor ?? null }] as const,
  branches: (ctx: IamContextKey, filter: { companyId?: string; cursor?: string | null }) =>
    [
      ...iamKeys.scope(ctx),
      "branches",
      { companyId: filter.companyId || null, cursor: filter.cursor || null },
    ] as const,
  roles: (ctx: IamContextKey) => [...iamKeys.scope(ctx), "roles"] as const,
  users: (ctx: IamContextKey, cursor?: string | null) =>
    [...iamKeys.scope(ctx), "users", { cursor: cursor ?? null }] as const,
  memberships: (ctx: IamContextKey, filter: { userId?: string; cursor?: string | null }) =>
    [
      ...iamKeys.scope(ctx),
      "memberships",
      { userId: filter.userId || null, cursor: filter.cursor || null },
    ] as const,
  sessions: (ctx: IamContextKey, filter: { userId?: string; cursor?: string | null }) =>
    [
      ...iamKeys.scope(ctx),
      "sessions",
      { userId: filter.userId || null, cursor: filter.cursor || null },
    ] as const,
};
