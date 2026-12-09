import { apiRequest } from "@/shared/api/http-client";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import type {
  BankAccountPage,
  BankAccountView,
  BankReconciliationPage,
  BankReconciliationView,
  BankStatementImportPage,
  BankStatementImportView,
  BankTransactionPage,
  CreateBankAccountRequest,
  CreateStatementImportRequest,
  MatchReconciliationRequest,
  ReconciliationContextKey,
  UndoReconciliationRequest,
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

export function fetchBankAccounts(
  context: ReconciliationContextKey,
  params: { cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<BankAccountPage> {
  const path = withQuery("/api/v1/bank-accounts", {
    cursor: params.cursor,
    limit: params.limit ?? 50,
  });
  return apiRequest<BankAccountPage>(path, { method: "GET", selection: context, signal });
}

export function createBankAccount(
  context: ReconciliationContextKey,
  payload: CreateBankAccountRequest,
  idempotencyKey = createIdempotencyKey("bank-acc"),
): Promise<BankAccountView> {
  return apiRequest<BankAccountView>("/api/v1/bank-accounts", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchStatementImports(
  context: ReconciliationContextKey,
  params: { bankAccountId?: string; cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<BankStatementImportPage> {
  const path = withQuery("/api/v1/bank-statement-imports", {
    bankAccountId: params.bankAccountId,
    cursor: params.cursor,
    limit: params.limit ?? 25,
  });
  return apiRequest<BankStatementImportPage>(path, { method: "GET", selection: context, signal });
}

export function importBankStatement(
  context: ReconciliationContextKey,
  payload: CreateStatementImportRequest,
  idempotencyKey = createIdempotencyKey("bank-imp"),
): Promise<BankStatementImportView> {
  return apiRequest<BankStatementImportView>("/api/v1/bank-statement-imports", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchBankTransactions(
  context: ReconciliationContextKey,
  params: { bankAccountId?: string; status?: string; cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<BankTransactionPage> {
  const path = withQuery("/api/v1/bank-transactions", {
    bankAccountId: params.bankAccountId,
    status: params.status,
    cursor: params.cursor,
    limit: params.limit ?? 25,
  });
  return apiRequest<BankTransactionPage>(path, { method: "GET", selection: context, signal });
}

export function fetchReconciliations(
  context: ReconciliationContextKey,
  params: { bankAccountId?: string; status?: string; cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<BankReconciliationPage> {
  const path = withQuery("/api/v1/reconciliations", {
    bankAccountId: params.bankAccountId,
    status: params.status,
    cursor: params.cursor,
    limit: params.limit ?? 25,
  });
  return apiRequest<BankReconciliationPage>(path, { method: "GET", selection: context, signal });
}

export function matchReconciliation(
  context: ReconciliationContextKey,
  payload: MatchReconciliationRequest,
  idempotencyKey = createIdempotencyKey("rec-match"),
): Promise<BankReconciliationView> {
  return apiRequest<BankReconciliationView>("/api/v1/reconciliations/match", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function undoReconciliation(
  context: ReconciliationContextKey,
  reconciliationId: string,
  payload: UndoReconciliationRequest,
  idempotencyKey = createIdempotencyKey("rec-undo"),
): Promise<BankReconciliationView> {
  return apiRequest<BankReconciliationView>(
    `/api/v1/reconciliations/${encodeURIComponent(reconciliationId)}/undo`,
    {
      method: "POST",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}
