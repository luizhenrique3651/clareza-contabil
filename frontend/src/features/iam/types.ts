import type { CursorPageResponse } from "@/features/financial/types";

export type CompanyStatus = "ACTIVE" | "INACTIVE" | "ARCHIVED";
export type ExplanationLevel = "ESSENTIAL" | "MANAGERIAL" | "TECHNICAL";
export type MembershipScope = "TENANT" | "COMPANY" | "BRANCH";
export type UserSessionStatus = "ACTIVE" | "REVOKED" | "EXPIRED";

export interface IamCompanyView {
  id: string;
  tenantId: string;
  legalName: string;
  tradeName: string | null;
  taxId: string;
  countryCode: string;
  currencyCode: string;
  timezone: string;
  status: CompanyStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCompanyRequest {
  legalName: string;
  tradeName?: string | null;
  taxId: string;
  countryCode?: string;
  currencyCode?: string;
  timezone?: string;
}

export interface UpdateCompanyRequest {
  legalName?: string;
  tradeName?: string | null;
  taxId?: string;
  timezone?: string;
  status?: CompanyStatus;
}

export interface IamBranchView {
  id: string;
  tenantId: string;
  companyId: string;
  code: string;
  name: string;
  taxId: string | null;
  status: CompanyStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBranchRequest {
  companyId: string;
  code: string;
  name: string;
  taxId?: string | null;
}

export interface UpdateBranchRequest {
  code?: string;
  name?: string;
  taxId?: string | null;
  status?: CompanyStatus;
}

export interface IamRoleView {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
  effectivePermissions: string[];
}

export interface IamRoleListResponse {
  items: IamRoleView[];
}

export interface InitialMembershipRequest {
  roleId: string;
  scope: MembershipScope;
  companyId?: string | null;
  branchId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
}

export interface IamUserView {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  explanationLevel: ExplanationLevel;
  locale: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUserRequest {
  email: string;
  displayName: string;
  password: string;
  explanationLevel?: ExplanationLevel;
  locale?: string;
  initialMembership?: InitialMembershipRequest | null;
}

export interface UpdateUserRequest {
  displayName?: string;
  email?: string;
  explanationLevel?: ExplanationLevel;
  locale?: string;
  isActive?: boolean;
}

export interface AdminResetPasswordRequest {
  newPassword: string;
}

export interface ChangeOwnPasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface PasswordChangeResultView {
  changed: boolean;
  revokedSessionsCount: number;
}

export interface IamMembershipView {
  id: string;
  tenantId: string;
  userId: string;
  userEmail: string;
  userDisplayName: string;
  roleId: string;
  roleCode: string;
  roleName: string;
  scope: MembershipScope;
  companyId: string | null;
  companyName: string | null;
  branchId: string | null;
  branchName: string | null;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMembershipRequest {
  userId: string;
  roleId: string;
  scope: MembershipScope;
  companyId?: string | null;
  branchId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
}

export interface UpdateMembershipRequest {
  roleId?: string;
  scope?: MembershipScope;
  companyId?: string | null;
  branchId?: string | null;
  isActive?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
}

export interface UserSessionView {
  id: string;
  tenantId: string;
  userId: string;
  userEmail?: string | null;
  userDisplayName?: string | null;
  authenticationSource: string;
  userAgent: string | null;
  isCurrent: boolean;
  status: UserSessionStatus;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface SessionRevokeResultView {
  id: string;
  userId: string;
  revoked: boolean;
  revokedAt: string;
  wasCurrentSession: boolean;
}

export interface IamContextKey {
  tenantId: string;
  companyId: string;
  branchId: string | null;
}

export type IamCompanyPage = CursorPageResponse<IamCompanyView>;
export type IamBranchPage = CursorPageResponse<IamBranchView>;
export type IamUserPage = CursorPageResponse<IamUserView>;
export type IamMembershipPage = CursorPageResponse<IamMembershipView>;
export type UserSessionPage = CursorPageResponse<UserSessionView>;
