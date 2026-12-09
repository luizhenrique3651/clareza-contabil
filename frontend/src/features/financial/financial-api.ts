import { apiRequest } from "@/shared/api/http-client";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import type {
  CancelFinancialRecordRequest,
  CostCenterView,
  CreateCategoryRequest,
  CreateCostCenterRequest,
  CreateFinancialAccountRequest,
  CreateFinancialRecordRequest,
  CreatePartyRequest,
  CreateSettlementRequest,
  CursorPageResponse,
  FinancialAccountView,
  FinancialCategoryView,
  FinancialContextKey,
  FinancialEventView,
  FinancialRecordView,
  FinancialRecordsFilter,
  FinancialSummaryView,
  PartyView,
  ReverseSettlementRequest,
} from "./types";

function withQuery(path: string, params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

export function fetchFinancialSummary(
  context: FinancialContextKey,
  signal?: AbortSignal,
): Promise<FinancialSummaryView> {
  return apiRequest<FinancialSummaryView>("/api/v1/financial-summary", {
    method: "GET",
    selection: context,
    signal,
  });
}

export function fetchFinancialRecords(
  context: FinancialContextKey,
  filter: FinancialRecordsFilter,
  signal?: AbortSignal,
): Promise<CursorPageResponse<FinancialRecordView>> {
  const path = withQuery("/api/v1/financial-records", {
    type: filter.type,
    status: filter.status,
    cursor: filter.cursor,
    limit: filter.limit ?? 25,
  });
  return apiRequest<CursorPageResponse<FinancialRecordView>>(path, {
    method: "GET",
    selection: context,
    signal,
  });
}

export function fetchFinancialRecordById(
  context: FinancialContextKey,
  recordId: string,
  signal?: AbortSignal,
): Promise<FinancialRecordView> {
  return apiRequest<FinancialRecordView>(`/api/v1/financial-records/${encodeURIComponent(recordId)}`, {
    method: "GET",
    selection: context,
    signal,
  });
}

export function fetchFinancialEvents(
  context: FinancialContextKey,
  params: { financialRecordId?: string | null; cursor?: string | null; limit?: number },
  signal?: AbortSignal,
): Promise<CursorPageResponse<FinancialEventView>> {
  const path = withQuery("/api/v1/financial-events", {
    financialRecordId: params.financialRecordId,
    cursor: params.cursor,
    limit: params.limit ?? 50,
  });
  return apiRequest<CursorPageResponse<FinancialEventView>>(path, {
    method: "GET",
    selection: context,
    signal,
  });
}

export function createFinancialRecord(
  context: FinancialContextKey,
  payload: CreateFinancialRecordRequest,
  idempotencyKey = createIdempotencyKey("fin-rec"),
): Promise<FinancialRecordView> {
  return apiRequest<FinancialRecordView>("/api/v1/financial-records", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function settleFinancialRecord(
  context: FinancialContextKey,
  recordId: string,
  payload: CreateSettlementRequest,
  idempotencyKey = createIdempotencyKey("fin-settle"),
): Promise<FinancialRecordView> {
  return apiRequest<FinancialRecordView>(
    `/api/v1/financial-records/${encodeURIComponent(recordId)}/settlements`,
    {
      method: "POST",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}

export function reverseSettlement(
  context: FinancialContextKey,
  recordId: string,
  settlementId: string,
  payload: ReverseSettlementRequest,
  idempotencyKey = createIdempotencyKey("fin-rev"),
): Promise<FinancialRecordView> {
  return apiRequest<FinancialRecordView>(
    `/api/v1/financial-records/${encodeURIComponent(recordId)}/settlements/${encodeURIComponent(settlementId)}/reverse`,
    {
      method: "POST",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}

export function cancelFinancialRecord(
  context: FinancialContextKey,
  recordId: string,
  payload: CancelFinancialRecordRequest,
  idempotencyKey = createIdempotencyKey("fin-cancel"),
): Promise<FinancialRecordView> {
  return apiRequest<FinancialRecordView>(
    `/api/v1/financial-records/${encodeURIComponent(recordId)}/cancel`,
    {
      method: "POST",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}

export function fetchFinancialParties(
  context: FinancialContextKey,
  params: { role?: string; cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<CursorPageResponse<PartyView>> {
  const path = withQuery("/api/v1/financial-parties", {
    role: params.role,
    cursor: params.cursor,
    limit: params.limit ?? 100,
  });
  return apiRequest<CursorPageResponse<PartyView>>(path, {
    method: "GET",
    selection: context,
    signal,
  });
}

export function createFinancialParty(
  context: FinancialContextKey,
  payload: CreatePartyRequest,
  idempotencyKey = createIdempotencyKey("cat-party"),
): Promise<PartyView> {
  return apiRequest<PartyView>("/api/v1/financial-parties", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchFinancialCategories(
  context: FinancialContextKey,
  params: { kind?: string; cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<CursorPageResponse<FinancialCategoryView>> {
  const path = withQuery("/api/v1/financial-categories", {
    kind: params.kind,
    cursor: params.cursor,
    limit: params.limit ?? 100,
  });
  return apiRequest<CursorPageResponse<FinancialCategoryView>>(path, {
    method: "GET",
    selection: context,
    signal,
  });
}

export function createFinancialCategory(
  context: FinancialContextKey,
  payload: CreateCategoryRequest,
  idempotencyKey = createIdempotencyKey("cat-cat"),
): Promise<FinancialCategoryView> {
  return apiRequest<FinancialCategoryView>("/api/v1/financial-categories", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchCostCenters(
  context: FinancialContextKey,
  params: { cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<CursorPageResponse<CostCenterView>> {
  const path = withQuery("/api/v1/cost-centers", {
    cursor: params.cursor,
    limit: params.limit ?? 100,
  });
  return apiRequest<CursorPageResponse<CostCenterView>>(path, {
    method: "GET",
    selection: context,
    signal,
  });
}

export function createCostCenter(
  context: FinancialContextKey,
  payload: CreateCostCenterRequest,
  idempotencyKey = createIdempotencyKey("cat-cc"),
): Promise<CostCenterView> {
  return apiRequest<CostCenterView>("/api/v1/cost-centers", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchFinancialAccounts(
  context: FinancialContextKey,
  params: { cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<CursorPageResponse<FinancialAccountView>> {
  const path = withQuery("/api/v1/financial-accounts", {
    cursor: params.cursor,
    limit: params.limit ?? 100,
  });
  return apiRequest<CursorPageResponse<FinancialAccountView>>(path, {
    method: "GET",
    selection: context,
    signal,
  });
}

export function createFinancialAccount(
  context: FinancialContextKey,
  payload: CreateFinancialAccountRequest,
  idempotencyKey = createIdempotencyKey("cat-acc"),
): Promise<FinancialAccountView> {
  return apiRequest<FinancialAccountView>("/api/v1/financial-accounts", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}
