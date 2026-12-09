import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelFinancialRecord,
  createCostCenter,
  createFinancialAccount,
  createFinancialCategory,
  createFinancialParty,
  createFinancialRecord,
  fetchCostCenters,
  fetchFinancialAccounts,
  fetchFinancialCategories,
  fetchFinancialParties,
  fetchFinancialRecords,
  fetchFinancialSummary,
  reverseSettlement,
  settleFinancialRecord,
} from "./financial-api";
import { financialKeys } from "./financial-keys";
import type {
  CancelFinancialRecordRequest,
  CreateCategoryRequest,
  CreateCostCenterRequest,
  CreateFinancialAccountRequest,
  CreateFinancialRecordRequest,
  CreatePartyRequest,
  CreateSettlementRequest,
  FinancialContextKey,
  FinancialRecordsFilter,
  ReverseSettlementRequest,
} from "./types";

export function useFinancialSummary(context: FinancialContextKey | null, enabled: boolean) {
  return useQuery({
    queryKey: context ? financialKeys.summary(context) : ["financial", "disabled", "summary"],
    queryFn: ({ signal }) => fetchFinancialSummary(context!, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useFinancialRecords(
  context: FinancialContextKey | null,
  filter: FinancialRecordsFilter,
  enabled: boolean,
) {
  return useQuery({
    queryKey: context ? financialKeys.records(context, filter) : ["financial", "disabled", "records"],
    queryFn: ({ signal }) => fetchFinancialRecords(context!, filter, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useFinancialParties(context: FinancialContextKey | null, enabled: boolean) {
  return useQuery({
    queryKey: context ? financialKeys.parties(context) : ["financial", "disabled", "parties"],
    queryFn: ({ signal }) => fetchFinancialParties(context!, { limit: 100 }, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useFinancialCategories(context: FinancialContextKey | null, enabled: boolean) {
  return useQuery({
    queryKey: context ? financialKeys.categories(context) : ["financial", "disabled", "categories"],
    queryFn: ({ signal }) => fetchFinancialCategories(context!, { limit: 100 }, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useCostCenters(context: FinancialContextKey | null, enabled: boolean) {
  return useQuery({
    queryKey: context ? financialKeys.costCenters(context) : ["financial", "disabled", "cost-centers"],
    queryFn: ({ signal }) => fetchCostCenters(context!, { limit: 100 }, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useFinancialAccounts(context: FinancialContextKey | null, enabled: boolean) {
  return useQuery({
    queryKey: context
      ? financialKeys.financialAccounts(context)
      : ["financial", "disabled", "financial-accounts"],
    queryFn: ({ signal }) => fetchFinancialAccounts(context!, { limit: 100 }, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useCreateFinancialRecord(context: FinancialContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateFinancialRecordRequest; idempotencyKey?: string }) =>
      createFinancialRecord(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: financialKeys.scope(context) });
    },
  });
}

export function useSettleFinancialRecord(context: FinancialContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      recordId: string;
      payload: CreateSettlementRequest;
      idempotencyKey?: string;
    }) => settleFinancialRecord(context, args.recordId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: financialKeys.scope(context) });
    },
  });
}

export function useReverseSettlement(context: FinancialContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      recordId: string;
      settlementId: string;
      payload: ReverseSettlementRequest;
      idempotencyKey?: string;
    }) =>
      reverseSettlement(
        context,
        args.recordId,
        args.settlementId,
        args.payload,
        args.idempotencyKey,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: financialKeys.scope(context) });
    },
  });
}

export function useCancelFinancialRecord(context: FinancialContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      recordId: string;
      payload: CancelFinancialRecordRequest;
      idempotencyKey?: string;
    }) => cancelFinancialRecord(context, args.recordId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: financialKeys.scope(context) });
    },
  });
}

export function useCreateParty(context: FinancialContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreatePartyRequest; idempotencyKey?: string }) =>
      createFinancialParty(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: financialKeys.parties(context) });
    },
  });
}

export function useCreateCategory(context: FinancialContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateCategoryRequest; idempotencyKey?: string }) =>
      createFinancialCategory(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: financialKeys.categories(context) });
    },
  });
}

export function useCreateCostCenter(context: FinancialContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateCostCenterRequest; idempotencyKey?: string }) =>
      createCostCenter(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: financialKeys.costCenters(context) });
    },
  });
}

export function useCreateFinancialAccount(context: FinancialContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateFinancialAccountRequest; idempotencyKey?: string }) =>
      createFinancialAccount(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: financialKeys.financialAccounts(context) });
    },
  });
}
