import { apiRequest } from "@/shared/api/http-client";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import type {
  AdminResetPasswordRequest,
  ChangeOwnPasswordRequest,
  CreateBranchRequest,
  CreateCompanyRequest,
  CreateMembershipRequest,
  CreateUserRequest,
  IamBranchPage,
  IamBranchView,
  IamCompanyPage,
  IamCompanyView,
  IamContextKey,
  IamMembershipPage,
  IamMembershipView,
  IamRoleListResponse,
  IamUserPage,
  IamUserView,
  PasswordChangeResultView,
  SessionRevokeResultView,
  UpdateBranchRequest,
  UpdateCompanyRequest,
  UpdateMembershipRequest,
  UpdateUserRequest,
  UserSessionPage,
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

// --- Self-service (/api/v1/me/*) ---

export function changeOwnPassword(
  context: IamContextKey,
  payload: ChangeOwnPasswordRequest,
  idempotencyKey = createIdempotencyKey("me-pwd"),
): Promise<PasswordChangeResultView> {
  return apiRequest<PasswordChangeResultView>("/api/v1/me/password", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchMySessions(
  context: IamContextKey,
  params: { cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<UserSessionPage> {
  const path = withQuery("/api/v1/me/sessions", {
    cursor: params.cursor,
    limit: params.limit ?? 25,
  });
  return apiRequest<UserSessionPage>(path, { method: "GET", selection: context, signal });
}

export function revokeMySession(
  context: IamContextKey,
  sessionId: string,
  idempotencyKey = createIdempotencyKey("me-rev"),
): Promise<SessionRevokeResultView> {
  return apiRequest<SessionRevokeResultView>(
    `/api/v1/me/sessions/${encodeURIComponent(sessionId)}/revoke`,
    {
      method: "POST",
      selection: context,
      idempotencyKey,
    },
  );
}

// --- IAM Companies & Branches ---

export function fetchIamCompanies(
  context: IamContextKey,
  params: { cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<IamCompanyPage> {
  const path = withQuery("/api/v1/iam/companies", {
    cursor: params.cursor,
    limit: params.limit ?? 50,
  });
  return apiRequest<IamCompanyPage>(path, { method: "GET", selection: context, signal });
}

export function createIamCompany(
  context: IamContextKey,
  payload: CreateCompanyRequest,
  idempotencyKey = createIdempotencyKey("iam-comp"),
): Promise<IamCompanyView> {
  return apiRequest<IamCompanyView>("/api/v1/iam/companies", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function updateIamCompany(
  context: IamContextKey,
  companyId: string,
  payload: UpdateCompanyRequest,
  idempotencyKey = createIdempotencyKey("iam-comp-upd"),
): Promise<IamCompanyView> {
  return apiRequest<IamCompanyView>(`/api/v1/iam/companies/${encodeURIComponent(companyId)}`, {
    method: "PATCH",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function fetchIamBranches(
  context: IamContextKey,
  params: { companyId?: string; cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<IamBranchPage> {
  const path = withQuery("/api/v1/iam/branches", {
    companyId: params.companyId,
    cursor: params.cursor,
    limit: params.limit ?? 50,
  });
  return apiRequest<IamBranchPage>(path, { method: "GET", selection: context, signal });
}

export function createIamBranch(
  context: IamContextKey,
  payload: CreateBranchRequest,
  idempotencyKey = createIdempotencyKey("iam-br"),
): Promise<IamBranchView> {
  return apiRequest<IamBranchView>("/api/v1/iam/branches", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function updateIamBranch(
  context: IamContextKey,
  branchId: string,
  payload: UpdateBranchRequest,
  idempotencyKey = createIdempotencyKey("iam-br-upd"),
): Promise<IamBranchView> {
  return apiRequest<IamBranchView>(`/api/v1/iam/branches/${encodeURIComponent(branchId)}`, {
    method: "PATCH",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

// --- IAM Roles, Users, Memberships & Sessions ---

export function fetchIamRoles(
  context: IamContextKey,
  signal?: AbortSignal,
): Promise<IamRoleListResponse> {
  return apiRequest<IamRoleListResponse>("/api/v1/iam/roles", {
    method: "GET",
    selection: context,
    signal,
  });
}

export function fetchIamUsers(
  context: IamContextKey,
  params: { cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<IamUserPage> {
  const path = withQuery("/api/v1/iam/users", {
    cursor: params.cursor,
    limit: params.limit ?? 25,
  });
  return apiRequest<IamUserPage>(path, { method: "GET", selection: context, signal });
}

export function createIamUser(
  context: IamContextKey,
  payload: CreateUserRequest,
  idempotencyKey = createIdempotencyKey("iam-usr"),
): Promise<IamUserView> {
  return apiRequest<IamUserView>("/api/v1/iam/users", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function updateIamUser(
  context: IamContextKey,
  userId: string,
  payload: UpdateUserRequest,
  idempotencyKey = createIdempotencyKey("iam-usr-upd"),
): Promise<IamUserView> {
  return apiRequest<IamUserView>(`/api/v1/iam/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function adminResetUserPassword(
  context: IamContextKey,
  userId: string,
  payload: AdminResetPasswordRequest,
  idempotencyKey = createIdempotencyKey("iam-usr-rst"),
): Promise<PasswordChangeResultView> {
  return apiRequest<PasswordChangeResultView>(
    `/api/v1/iam/users/${encodeURIComponent(userId)}/reset-password`,
    {
      method: "POST",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}

export function fetchIamMemberships(
  context: IamContextKey,
  params: { userId?: string; cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<IamMembershipPage> {
  const path = withQuery("/api/v1/iam/memberships", {
    userId: params.userId,
    cursor: params.cursor,
    limit: params.limit ?? 25,
  });
  return apiRequest<IamMembershipPage>(path, { method: "GET", selection: context, signal });
}

export function createIamMembership(
  context: IamContextKey,
  payload: CreateMembershipRequest,
  idempotencyKey = createIdempotencyKey("iam-mbr"),
): Promise<IamMembershipView> {
  return apiRequest<IamMembershipView>("/api/v1/iam/memberships", {
    method: "POST",
    body: payload,
    selection: context,
    idempotencyKey,
  });
}

export function updateIamMembership(
  context: IamContextKey,
  membershipId: string,
  payload: UpdateMembershipRequest,
  idempotencyKey = createIdempotencyKey("iam-mbr-upd"),
): Promise<IamMembershipView> {
  return apiRequest<IamMembershipView>(
    `/api/v1/iam/memberships/${encodeURIComponent(membershipId)}`,
    {
      method: "PATCH",
      body: payload,
      selection: context,
      idempotencyKey,
    },
  );
}

export function fetchIamSessions(
  context: IamContextKey,
  params: { userId?: string; cursor?: string | null; limit?: number } = {},
  signal?: AbortSignal,
): Promise<UserSessionPage> {
  const path = withQuery("/api/v1/iam/sessions", {
    userId: params.userId,
    cursor: params.cursor,
    limit: params.limit ?? 25,
  });
  return apiRequest<UserSessionPage>(path, { method: "GET", selection: context, signal });
}

export function revokeIamSession(
  context: IamContextKey,
  sessionId: string,
  idempotencyKey = createIdempotencyKey("iam-ses-rev"),
): Promise<SessionRevokeResultView> {
  return apiRequest<SessionRevokeResultView>(
    `/api/v1/iam/sessions/${encodeURIComponent(sessionId)}/revoke`,
    {
      method: "POST",
      selection: context,
      idempotencyKey,
    },
  );
}
