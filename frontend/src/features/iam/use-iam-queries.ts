import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  adminResetUserPassword,
  changeOwnPassword,
  createIamBranch,
  createIamCompany,
  createIamMembership,
  createIamUser,
  fetchIamBranches,
  fetchIamCompanies,
  fetchIamMemberships,
  fetchIamRoles,
  fetchIamSessions,
  fetchIamUsers,
  fetchMySessions,
  revokeIamSession,
  revokeMySession,
  updateIamBranch,
  updateIamCompany,
  updateIamMembership,
  updateIamUser,
} from "./iam-api";
import { iamKeys } from "./iam-keys";
import type {
  AdminResetPasswordRequest,
  ChangeOwnPasswordRequest,
  CreateBranchRequest,
  CreateCompanyRequest,
  CreateMembershipRequest,
  CreateUserRequest,
  IamContextKey,
  UpdateBranchRequest,
  UpdateCompanyRequest,
  UpdateMembershipRequest,
  UpdateUserRequest,
} from "./types";

export function useMySessions(
  context: IamContextKey | null,
  cursor: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: context ? iamKeys.meSessions(context, cursor) : ["iam", "disabled", "me-sessions"],
    queryFn: ({ signal }) => fetchMySessions(context!, { cursor, limit: 25 }, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useChangeOwnPassword(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: ChangeOwnPasswordRequest; idempotencyKey?: string }) =>
      changeOwnPassword(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useRevokeMySession(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { sessionId: string; idempotencyKey?: string }) =>
      revokeMySession(context, args.sessionId, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useIamCompanies(
  context: IamContextKey | null,
  cursor: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: context ? iamKeys.companies(context, cursor) : ["iam", "disabled", "companies"],
    queryFn: ({ signal }) => fetchIamCompanies(context!, { cursor, limit: 50 }, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useIamBranches(
  context: IamContextKey | null,
  filter: { companyId?: string; cursor?: string | null },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context ? iamKeys.branches(context, filter) : ["iam", "disabled", "branches"],
    queryFn: ({ signal }) =>
      fetchIamBranches(
        context!,
        { companyId: filter.companyId, cursor: filter.cursor, limit: 50 },
        signal,
      ),
    enabled: Boolean(context) && enabled,
  });
}

export function useIamRoles(context: IamContextKey | null, enabled: boolean) {
  return useQuery({
    queryKey: context ? iamKeys.roles(context) : ["iam", "disabled", "roles"],
    queryFn: ({ signal }) => fetchIamRoles(context!, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useIamUsers(
  context: IamContextKey | null,
  cursor: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: context ? iamKeys.users(context, cursor) : ["iam", "disabled", "users"],
    queryFn: ({ signal }) => fetchIamUsers(context!, { cursor, limit: 25 }, signal),
    enabled: Boolean(context) && enabled,
  });
}

export function useIamMemberships(
  context: IamContextKey | null,
  filter: { userId?: string; cursor?: string | null },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context ? iamKeys.memberships(context, filter) : ["iam", "disabled", "memberships"],
    queryFn: ({ signal }) =>
      fetchIamMemberships(
        context!,
        { userId: filter.userId, cursor: filter.cursor, limit: 25 },
        signal,
      ),
    enabled: Boolean(context) && enabled,
  });
}

export function useIamSessions(
  context: IamContextKey | null,
  filter: { userId?: string; cursor?: string | null },
  enabled: boolean,
) {
  return useQuery({
    queryKey: context ? iamKeys.sessions(context, filter) : ["iam", "disabled", "sessions"],
    queryFn: ({ signal }) =>
      fetchIamSessions(
        context!,
        { userId: filter.userId, cursor: filter.cursor, limit: 25 },
        signal,
      ),
    enabled: Boolean(context) && enabled,
  });
}

export function useCreateIamCompany(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateCompanyRequest; idempotencyKey?: string }) =>
      createIamCompany(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useUpdateIamCompany(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      companyId: string;
      payload: UpdateCompanyRequest;
      idempotencyKey?: string;
    }) => updateIamCompany(context, args.companyId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useCreateIamBranch(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateBranchRequest; idempotencyKey?: string }) =>
      createIamBranch(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useUpdateIamBranch(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      branchId: string;
      payload: UpdateBranchRequest;
      idempotencyKey?: string;
    }) => updateIamBranch(context, args.branchId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useCreateIamUser(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateUserRequest; idempotencyKey?: string }) =>
      createIamUser(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useUpdateIamUser(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { userId: string; payload: UpdateUserRequest; idempotencyKey?: string }) =>
      updateIamUser(context, args.userId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useAdminResetUserPassword(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      userId: string;
      payload: AdminResetPasswordRequest;
      idempotencyKey?: string;
    }) => adminResetUserPassword(context, args.userId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useCreateIamMembership(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { payload: CreateMembershipRequest; idempotencyKey?: string }) =>
      createIamMembership(context, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useUpdateIamMembership(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      membershipId: string;
      payload: UpdateMembershipRequest;
      idempotencyKey?: string;
    }) => updateIamMembership(context, args.membershipId, args.payload, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}

export function useRevokeIamSession(context: IamContextKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { sessionId: string; idempotencyKey?: string }) =>
      revokeIamSession(context, args.sessionId, args.idempotencyKey),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iamKeys.scope(context) });
    },
  });
}
