import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { financialKeys } from "@/features/financial/financial-keys";
import {
  createBankAccount,
  fetchBankAccounts,
  fetchBankTransactions,
  fetchReconciliations,
  fetchStatementImports,
  importBankStatement,
  matchReconciliation,
  undoReconciliation,
} from "./reconciliation-api";
import { reconciliationKeys } from "./reconciliation-keys";
import type {
  CreateBankAccountRequest,
  CreateStatementImportRequest,
  MatchReconciliationRequest,
  ReconciliationContextKey,
  UndoReconciliationRequest,
} from "./types";

export function useBankAccounts(context: ReconciliationContextKey | null, enabled: boolean) {
  return useQuery({
    queryKey: context
      ? reconciliationKeys.bankAccounts(context)
      : ["reconciliation", "disabled", "bank-accounts"],
    queryFn: ({ signal }) => fetchBankAccounts(context!, { limit: 50 }, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useStatementImports(
  context: ReconciliationContextKey | null,
  filter: { bankAccountId?: string; cursor?: string | null },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? reconciliationKeys.statementImports(context, filter)
      : ["reconciliation", "disabled", "statement-imports"],
    queryFn: ({ signal }) =>
      fetchStatementImports(
        context!,
        { bankAccountId: filter.bankAccountId, cursor: filter.cursor, limit: 25 },
        signal,
      ),
    enabled: Boolean(context) && enabled,
  });
}

export function useBankTransactions(
  context: ReconciliationContextKey | null,
  filter: { bankAccountId?: string; status?: string; cursor?: string | null },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? reconciliationKeys.bankTransactions(context, filter)
      : ["reconciliation", "disabled", "bank-transactions"],
    queryFn: ({ signal }) =>
      fetchBankTransactions(
        context!,
        {
          bankAccountId: filter.bankAccountId,
          status: filter.status,
          cursor: filter.cursor,
          limit: 25,
        },
        signal,
      ),
    enabled: Boolean(context) && enabled,
  });
}

export function useReconciliations(
  context: ReconciliationContextKey | null,
  filter: { bankAccountId?: string; status?: string; cursor?: string | null },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context
      ? reconciliationKeys.reconciliations(context, filter)
      : ["reconciliation", "disabled", "reconciliations"],
    queryFn: ({ signal }) =>
      fetchReconciliations(
        context!,
        {
          bankAccountId: filter.bankAccountId,
          status: filter.status,
          cursor: filter.cursor,
          limit: 25,
        },
        signal,
      ),
    enabled: Boolean(context) && enabled,
  });
}

export function useCreateBankAccount(context: ReconciliationContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateBankAccountRequest; idempotencyKey?: string }) =>
      createBankAccount(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reconciliationKeys.scope(context) });
    },
  });
}

export function useImportBankStatement(context: ReconciliationContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateStatementImportRequest; idempotencyKey?: string }) =>
      importBankStatement(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reconciliationKeys.scope(context) });
    },
  });
}

export function useMatchReconciliation(context: ReconciliationContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: MatchReconciliationRequest; idempotencyKey?: string }) =>
      matchReconciliation(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reconciliationKeys.scope(context) });
      void queryClient.invalidateQueries({ queryKey: financialKeys.scope(context) });
    },
  });
}

export function useUndoReconciliation(context: ReconciliationContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      reconciliationId: string;
      payload: UndoReconciliationRequest;
      idempotencyKey?: string;
    }) => undoReconciliation(context, args.reconciliationId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reconciliationKeys.scope(context) });
      void queryClient.invalidateQueries({ queryKey: financialKeys.scope(context) });
    },
  });
}
