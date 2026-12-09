import { apiRequest } from "@/shared/api/http-client";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import type {
  AccountingAccountPage,
  AccountingAccountView,
  AccountingContextKey,
  AccountingPeriodListResponse,
  AccountingPeriodView,
  AccountingPostingSettingsView,
  CloseAccountingPeriodRequest,
  CreateAccountingAccountRequest,
  CreateJournalEntryRequest,
  DreReportView,
  GeneralLedgerReportView,
  JournalEntryDetailView,
  JournalEntryPage,
  ReopenAccountingPeriodRequest,
  ReverseJournalEntryRequest,
  TrialBalanceReportView,
  UpsertAccountingPostingSettingsRequest,
} from "./types";

function withQuery(
  path: string,
  params: Record<string, string | number | boolean | null | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

export function fetchAccountingAccounts(
  context: AccountingContextKey,
  params: {
    accountType?: string;
    isPosting?: boolean;
    includeInactive?: boolean;
    cursor?: string | null;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<AccountingAccountPage> {
  const path = withQuery("/api/v1/accounting/accounts", {
    accountType: params.accountType,
    isPosting: params.isPosting,
    includeInactive: params.includeInactive,
    cursor: params.cursor,
    limit: params.limit ?? 50,
  });
  return apiRequest<AccountingAccountPage>(path, { method: "GET", selection: context, signal });
}

export function createAccountingAccount(
  context: AccountingContextKey,
  payload: CreateAccountingAccountRequest,
  idempotencyKey = createIdempotencyKey("acc-acct"),
): Promise<AccountingAccountView> {
  return apiRequest<AccountingAccountView>("/api/v1/accounting/accounts", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchJournalEntries(
  context: AccountingContextKey,
  params: {
    status?: string;
    fromDate?: string;
    toDate?: string;
    cursor?: string | null;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<JournalEntryPage> {
  const path = withQuery("/api/v1/accounting/entries", {
    status: params.status,
    fromDate: params.fromDate,
    toDate: params.toDate,
    cursor: params.cursor,
    limit: params.limit ?? 25,
  });
  return apiRequest<JournalEntryPage>(path, { method: "GET", selection: context, signal });
}

export function fetchJournalEntryById(
  context: AccountingContextKey,
  entryId: string,
  signal?: AbortSignal,
): Promise<JournalEntryDetailView> {
  return apiRequest<JournalEntryDetailView>(
    `/api/v1/accounting/entries/${encodeURIComponent(entryId)}`,
    { method: "GET", selection: context, signal },
  );
}

export function createJournalEntry(
  context: AccountingContextKey,
  payload: CreateJournalEntryRequest,
  idempotencyKey = createIdempotencyKey("acc-je"),
): Promise<JournalEntryDetailView> {
  return apiRequest<JournalEntryDetailView>("/api/v1/accounting/entries", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function postJournalEntry(
  context: AccountingContextKey,
  entryId: string,
  idempotencyKey = createIdempotencyKey("acc-post"),
): Promise<JournalEntryDetailView> {
  return apiRequest<JournalEntryDetailView>(
    `/api/v1/accounting/entries/${encodeURIComponent(entryId)}/post`,
    {
      method: "POST",
      selection: context,
      idempotencyKey,
    },
  );
}

export function reverseJournalEntry(
  context: AccountingContextKey,
  entryId: string,
  payload: ReverseJournalEntryRequest,
  idempotencyKey = createIdempotencyKey("acc-rev"),
): Promise<JournalEntryDetailView> {
  return apiRequest<JournalEntryDetailView>(
    `/api/v1/accounting/entries/${encodeURIComponent(entryId)}/reverse`,
    {
      method: "POST",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}

export function fetchAccountingPeriods(
  context: AccountingContextKey,
  params: { year?: number; status?: string } = {},
  signal?: AbortSignal,
): Promise<AccountingPeriodListResponse> {
  const path = withQuery("/api/v1/accounting/periods", {
    year: params.year,
    status: params.status,
  });
  return apiRequest<AccountingPeriodListResponse>(path, {
    method: "GET",
    selection: context,
    signal,
  });
}

export function closeAccountingPeriod(
  context: AccountingContextKey,
  year: number,
  month: number,
  payload: CloseAccountingPeriodRequest = {},
  idempotencyKey = createIdempotencyKey("acc-close"),
): Promise<AccountingPeriodView> {
  return apiRequest<AccountingPeriodView>(
    `/api/v1/accounting/periods/${year}/${month}/close`,
    {
      method: "POST",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}

export function reopenAccountingPeriod(
  context: AccountingContextKey,
  year: number,
  month: number,
  payload: ReopenAccountingPeriodRequest,
  idempotencyKey = createIdempotencyKey("acc-reopen"),
): Promise<AccountingPeriodView> {
  return apiRequest<AccountingPeriodView>(
    `/api/v1/accounting/periods/${year}/${month}/reopen`,
    {
      method: "POST",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}

export function fetchAccountingPostingSettings(
  context: AccountingContextKey,
  signal?: AbortSignal,
): Promise<AccountingPostingSettingsView> {
  return apiRequest<AccountingPostingSettingsView>("/api/v1/accounting/posting-settings", {
    method: "GET",
    selection: context,
    signal,
  });
}

export function upsertAccountingPostingSettings(
  context: AccountingContextKey,
  payload: UpsertAccountingPostingSettingsRequest,
  idempotencyKey = createIdempotencyKey("acc-pset"),
): Promise<AccountingPostingSettingsView> {
  return apiRequest<AccountingPostingSettingsView>("/api/v1/accounting/posting-settings", {
    method: "PUT",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchTrialBalanceReport(
  context: AccountingContextKey,
  params: { fromDate: string; toDate: string; includeZeroBalance?: boolean },
  signal?: AbortSignal,
): Promise<TrialBalanceReportView> {
  const path = withQuery("/api/v1/accounting/reports/trial-balance", {
    fromDate: params.fromDate,
    toDate: params.toDate,
    branchId: context.branchId,
    includeZeroBalance: params.includeZeroBalance,
  });
  return apiRequest<TrialBalanceReportView>(path, { method: "GET", selection: context, signal });
}

export function fetchGeneralLedgerReport(
  context: AccountingContextKey,
  params: { accountId: string; fromDate: string; toDate: string; cursor?: string | null; limit?: number },
  signal?: AbortSignal,
): Promise<GeneralLedgerReportView> {
  const path = withQuery("/api/v1/accounting/reports/general-ledger", {
    accountId: params.accountId,
    fromDate: params.fromDate,
    toDate: params.toDate,
    branchId: context.branchId,
    cursor: params.cursor,
    limit: params.limit ?? 50,
  });
  return apiRequest<GeneralLedgerReportView>(path, { method: "GET", selection: context, signal });
}

export function fetchDreReport(
  context: AccountingContextKey,
  params: { fromDate: string; toDate: string; includeEntryIds?: boolean },
  signal?: AbortSignal,
): Promise<DreReportView> {
  const path = withQuery("/api/v1/accounting/reports/dre", {
    fromDate: params.fromDate,
    toDate: params.toDate,
    branchId: context.branchId,
    includeEntryIds: params.includeEntryIds ?? true,
  });
  return apiRequest<DreReportView>(path, { method: "GET", selection: context, signal });
}
