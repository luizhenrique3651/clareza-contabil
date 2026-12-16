package br.com.mouraoclareza.iam.domain;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * Modelos de domínio puro para administração IAM (CLZ-026 & CLZ-027 / ADR-009).
 * Zero dependência de Spring ou Servlet; nunca inclui passwordHash, tokenHash ou ipHash.
 */
public final class IamAdminModels {

    private IamAdminModels() {
    }

    public record IamCompanyView(
            UUID id,
            UUID tenantId,
            String legalName,
            String tradeName,
            String taxId,
            String countryCode,
            String currencyCode,
            String timezone,
            String status,
            OffsetDateTime createdAt,
            OffsetDateTime updatedAt
    ) {
    }

    public record CreateCompanyRequest(
            String legalName,
            String tradeName,
            String taxId,
            String countryCode,
            String currencyCode,
            String timezone
    ) {
    }

    public record UpdateCompanyRequest(
            String legalName,
            String tradeName,
            String taxId,
            String timezone,
            String status
    ) {
    }

    public record IamBranchView(
            UUID id,
            UUID tenantId,
            UUID companyId,
            String code,
            String name,
            String taxId,
            String status,
            OffsetDateTime createdAt,
            OffsetDateTime updatedAt
    ) {
    }

    public record CreateBranchRequest(
            UUID companyId,
            String code,
            String name,
            String taxId
    ) {
    }

    public record UpdateBranchRequest(
            String code,
            String name,
            String taxId,
            String status
    ) {
    }

    public record IamRoleView(
            UUID id,
            UUID tenantId,
            String code,
            String name,
            String description,
            boolean isSystem,
            List<String> permissions,
            List<String> effectivePermissions
    ) {
    }

    public record IamRoleListResponse(
            List<IamRoleView> items
    ) {
    }

    public record InitialMembershipRequest(
            UUID roleId,
            String scope,
            UUID companyId,
            UUID branchId,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt
    ) {
    }

    public record IamUserView(
            UUID id,
            UUID tenantId,
            String email,
            String displayName,
            String explanationLevel,
            String locale,
            boolean isActive,
            OffsetDateTime lastLoginAt,
            OffsetDateTime createdAt,
            OffsetDateTime updatedAt
    ) {
    }

    public record CreateUserRequest(
            String email,
            String displayName,
            String password,
            String explanationLevel,
            String locale,
            InitialMembershipRequest initialMembership
    ) {
    }

    public record UpdateUserRequest(
            String displayName,
            String email,
            String explanationLevel,
            String locale,
            Boolean isActive
    ) {
    }

    public record AdminResetPasswordRequest(
            String newPassword
    ) {
    }

    public record ChangeOwnPasswordRequest(
            String currentPassword,
            String newPassword
    ) {
    }

    public record PasswordChangeResultView(
            boolean changed,
            int revokedSessionsCount
    ) {
    }

    public record IamMembershipView(
            UUID id,
            UUID tenantId,
            UUID userId,
            String userEmail,
            String userDisplayName,
            UUID roleId,
            String roleCode,
            String roleName,
            String scope,
            UUID companyId,
            String companyName,
            UUID branchId,
            String branchName,
            boolean isActive,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt,
            OffsetDateTime createdAt,
            OffsetDateTime updatedAt
    ) {
    }

    public record CreateMembershipRequest(
            UUID userId,
            UUID roleId,
            String scope,
            UUID companyId,
            UUID branchId,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt
    ) {
    }

    public record UpdateMembershipRequest(
            UUID roleId,
            String scope,
            UUID companyId,
            UUID branchId,
            Boolean isActive,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt
    ) {
    }

    public record UserSessionView(
            UUID id,
            UUID tenantId,
            UUID userId,
            String userEmail,
            String userDisplayName,
            String authenticationSource,
            String userAgent,
            boolean isCurrent,
            String status,
            OffsetDateTime createdAt,
            OffsetDateTime expiresAt,
            OffsetDateTime revokedAt
    ) {
    }

    public record SessionRevokeResultView(
            UUID id,
            UUID userId,
            boolean revoked,
            OffsetDateTime revokedAt,
            boolean wasCurrentSession
    ) {
    }
}
