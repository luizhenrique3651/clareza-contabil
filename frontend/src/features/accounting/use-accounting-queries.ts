import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  closeAccountingPeriod,
  createAccountingAccount,
  createJournalEntry,
  fetchAccountingAccounts,
  fetchAccountingPeriods,
  fetchAccountingPostingSettings,
  fetchDreReport,
  fetchGeneralLedgerReport,
  fetchJournalEntries,
  fetchTrialBalanceReport,
  postJournalEntry,
  reopenAccountingPeriod,
  reverseJournalEntry,
  upsertAccountingPostingSettings,
} from "./accounting-api";
import { accountingKeys } from "./accounting-keys";
import type {
  AccountingContextKey,
  CloseAccountingPeriodRequest,
  CreateAccountingAccountRequest,
  CreateJournalEntryRequest,
  ReopenAccountingPeriodRequest,
  ReverseJournalEntryRequest,
  UpsertAccountingPostingSettingsRequest,
} from "./types";

export function useAccountingAccounts(
  context: AccountingContextKey | null,
  filter: { accountType?: string; isPosting?: boolean; cursor?: string | null; limit?: number },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? accountingKeys.accounts(context, filter)
      : ["accounting", "disabled", "accounts"],
    queryFn: ({ signal }) =>
      fetchAccountingAccounts(
        context!,
        {
          accountType: filter.accountType,
          isPosting: filter.isPosting,
          cursor: filter.cursor,
          limit: filter.limit ?? 50,
        },
        signal,
      ),
    enabled: Boolean(context) && enabled,
  });
}

export function useJournalEntries(
  context: AccountingContextKey | null,
  filter: { status?: string; fromDate?: string; toDate?: string; cursor?: string | null },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? accountingKeys.entries(context, filter)
      : ["accounting", "disabled", "entries"],
    queryFn: ({ signal }) =>
      fetchJournalEntries(
        context!,
        {
          status: filter.status,
          fromDate: filter.fromDate,
          toDate: filter.toDate,
          cursor: filter.cursor,
          limit: 25,
        },
        signal,
      ),
    enabled: Boolean(context) && enabled,
  });
}

export function useAccountingPeriods(
  context: AccountingContextKey | null,
  filter: { year?: number; status?: string },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? accountingKeys.periods(context, filter)
      : ["accounting", "disabled", "periods"],
    queryFn: ({ signal }) => fetchAccountingPeriods(context!, filter, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useCreateAccountingAccount(context: AccountingContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateAccountingAccountRequest; idempotencyKey?: string }) =>
      createAccountingAccount(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.scope(context) });
    },
  });
}

export function useCreateJournalEntry(context: AccountingContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateJournalEntryRequest; idempotencyKey?: string }) =>
      createJournalEntry(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.scope(context) });
    },
  });
}

export function usePostJournalEntry(context: AccountingContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { entryId: string; idempotencyKey?: string }) =>
      postJournalEntry(context, args.entryId, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.scope(context) });
    },
  });
}

export function useReverseJournalEntry(context: AccountingContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      entryId: string;
      payload: ReverseJournalEntryRequest;
      idempotencyKey?: string;
    }) => reverseJournalEntry(context, args.entryId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.scope(context) });
    },
  });
}

export function useCloseAccountingPeriod(context: AccountingContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      year: number;
      month: number;
      payload?: CloseAccountingPeriodRequest;
      idempotencyKey?: string;
    }) => closeAccountingPeriod(context, args.year, args.month, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.scope(context) });
    },
  });
}

export function useReopenAccountingPeriod(context: AccountingContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      year: number;
      month: number;
      payload: ReopenAccountingPeriodRequest;
      idempotencyKey?: string;
    }) => reopenAccountingPeriod(context, args.year, args.month, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.scope(context) });
    },
  });
}

export function useAccountingPostingSettings(
  context: AccountingContextKey | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? accountingKeys.postingSettings(context)
      : ["accounting", "disabled", "posting-settings"],
    queryFn: ({ signal }) => fetchAccountingPostingSettings(context!, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useUpsertAccountingPostingSettings(context: AccountingContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      payload: UpsertAccountingPostingSettingsRequest;
      idempotencyKey?: string;
    }) => upsertAccountingPostingSettings(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: accountingKeys.scope(context) });
    },
  });
}

export function useTrialBalanceReport(
  context: AccountingContextKey | null,
  filter: { fromDate: string; toDate: string; includeZeroBalance: boolean },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? accountingKeys.trialBalance(context, filter)
      : ["accounting", "disabled", "trial-balance"],
    queryFn: ({ signal }) => fetchTrialBalanceReport(context!, filter, signal),
    enabled: Boolean(context) && enabled && Boolean(filter.fromDate) && Boolean(filter.toDate),
  });
}

export function useGeneralLedgerReport(
  context: AccountingContextKey | null,
  filter: { accountId: string; fromDate: string; toDate: string; cursor?: string | null },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? accountingKeys.generalLedger(context, filter)
      : ["accounting", "disabled", "general-ledger"],
    queryFn: ({ signal }) => fetchGeneralLedgerReport(context!, filter, signal),
    enabled:
      Boolean(context) &&
      enabled &&
      Boolean(filter.accountId) &&
      Boolean(filter.fromDate) &&
      Boolean(filter.toDate),
  });
}

export function useDreReport(
  context: AccountingContextKey | null,
  filter: { fromDate: string; toDate: string },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context ? accountingKeys.dre(context, filter) : ["accounting", "disabled", "dre"],
    queryFn: ({ signal }) =>
      fetchDreReport(context!, { ...filter, includeEntryIds: true }, signal),
    enabled: Boolean(context) && enabled && Boolean(filter.fromDate) && Boolean(filter.toDate),
  });
}
