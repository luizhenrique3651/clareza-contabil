import React, { useMemo, useRef, useState } from "react";
import {
  canManageCompanyCatalogs,
  canManageIam,
  canManageTenantCompanies,
  hasPermission,
} from "@/features/auth/permissions";
import { useApplicationContext } from "@/features/context-selector/ApplicationContext";
import { ProblemAlert } from "@/features/financial/components/ProblemAlert";
import { formatInstantManausPtBr } from "@/shared/utils/date";
import { createIdempotencyKey } from "@/shared/utils/idempotency";
import {
  adminResetPasswordSchema,
  createBranchSchema,
  createCompanySchema,
  createMembershipSchema,
  createUserSchema,
} from "./schemas";
import type { CompanyStatus, IamContextKey, MembershipScope } from "./types";
import {
  useAdminResetUserPassword,
  useCreateIamBranch,
  useCreateIamCompany,
  useCreateIamMembership,
  useCreateIamUser,
  useIamBranches,
  useIamCompanies,
  useIamMemberships,
  useIamRoles,
  useIamSessions,
  useIamUsers,
  useRevokeIamSession,
  useUpdateIamBranch,
  useUpdateIamCompany,
  useUpdateIamMembership,
  useUpdateIamUser,
} from "./use-iam-queries";

type IamSubTab = "users" | "org" | "roles" | "sessions";

interface IamWorkspaceProps {
  onCurrentSessionRevoked?: () => void;
}

export function IamWorkspace({ onCurrentSessionRevoked }: IamWorkspaceProps) {
  const { identity } = useApplicationContext();

  const context: IamContextKey | null = useMemo(() => {
    if (!identity) return null;
    return {
      tenantId: identity.activeContext.tenantId,
      companyId: identity.activeContext.companyId,
      branchId: identity.activeContext.branchId,
    };
  }, [identity]);

  const permissions = identity?.activeContext.permissions ?? [];
  const isTenantWide = Boolean(identity?.activeContext.tenantWideAccess);
  const canCompanyScope = identity ? canManageCompanyCatalogs(identity.activeContext) : false;
  const canManage = identity ? canManageIam(permissions, identity.activeContext) : false;
  const canManageUsers = canCompanyScope && hasPermission(permissions, "users.manage");
  const canManageOrg =
    canCompanyScope &&
    (hasPermission(permissions, "users.manage") || hasPermission(permissions, "companies.manage"));
  const canViewRoles =
    canCompanyScope &&
    (hasPermission(permissions, "users.manage") || hasPermission(permissions, "permissions.manage"));
  const canManageCompanies = identity
    ? canManageTenantCompanies(permissions, identity.activeContext)
    : false;

  const [subTab, setSubTab] = useState<IamSubTab>(() =>
    canManageUsers ? "users" : canManageOrg ? "org" : "roles",
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Cursors
  const [usersCursor, setUsersCursor] = useState<string | null>(null);
  const [usersHistory, setUsersHistory] = useState<string[]>([]);
  const [membershipsCursor, setMembershipsCursor] = useState<string | null>(null);
  const [membershipsHistory, setMembershipsHistory] = useState<string[]>([]);
  const [sessionsCursor, setSessionsCursor] = useState<string | null>(null);
  const [sessionsHistory, setSessionsHistory] = useState<string[]>([]);

  // User creation form
  const [userEmail, setUserEmail] = useState("");
  const [userDisplayName, setUserDisplayName] = useState("");
  const [userPassword, setUserPassword] = useState("");
  const [userKey, setUserKey] = useState(() => createIdempotencyKey("iam-usr"));

  // Reset password target
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [resetKey, setResetKey] = useState(() => createIdempotencyKey("iam-rst"));

  // Membership creation form
  const [mbrUserId, setMbrUserId] = useState("");
  const [mbrRoleId, setMbrRoleId] = useState("");
  const [mbrScope, setMbrScope] = useState<MembershipScope>("COMPANY");
  const [mbrCompanyId, setMbrCompanyId] = useState(() => context?.companyId ?? "");
  const [mbrBranchId, setMbrBranchId] = useState("");
  const [mbrKey, setMbrKey] = useState(() => createIdempotencyKey("iam-mbr"));

  // Company & Branch forms
  const [compLegalName, setCompLegalName] = useState("");
  const [compTradeName, setCompTradeName] = useState("");
  const [compTaxId, setCompTaxId] = useState("");
  const [compKey, setCompKey] = useState(() => createIdempotencyKey("iam-comp"));

  const [brCompanyId, setBrCompanyId] = useState(() => context?.companyId ?? "");
  const [brCode, setBrCode] = useState("");
  const [brName, setBrName] = useState("");
  const [brKey, setBrKey] = useState(() => createIdempotencyKey("iam-br"));

  const fallbackCtx = context ?? { tenantId: "", companyId: "", branchId: null };
  const createUserMut = useCreateIamUser(fallbackCtx);
  const updateUserMut = useUpdateIamUser(fallbackCtx);
  const resetPwdMut = useAdminResetUserPassword(fallbackCtx);
  const createMbrMut = useCreateIamMembership(fallbackCtx);
  const updateMbrMut = useUpdateIamMembership(fallbackCtx);
  const createCompMut = useCreateIamCompany(fallbackCtx);
  const updateCompMut = useUpdateIamCompany(fallbackCtx);
  const createBrMut = useCreateIamBranch(fallbackCtx);
  const updateBrMut = useUpdateIamBranch(fallbackCtx);
  const revokeSessionMut = useRevokeIamSession(fallbackCtx);

  const activeContextRef = useRef(context);
  activeContextRef.current = context;

  function isSameContext(snapshot: IamContextKey): boolean {
    const cur = activeContextRef.current;
    return (
      Boolean(cur) &&
      cur!.tenantId === snapshot.tenantId &&
      cur!.companyId === snapshot.companyId &&
      cur!.branchId === snapshot.branchId
    );
  }

  function resetAllMutations() {
    createUserMut.reset();
    updateUserMut.reset();
    resetPwdMut.reset();
    createMbrMut.reset();
    updateMbrMut.reset();
    createCompMut.reset();
    updateCompMut.reset();
    createBrMut.reset();
    updateBrMut.reset();
    revokeSessionMut.reset();
  }

  function switchSubTab(next: IamSubTab) {
    setSubTab(next);
    setNotice(null);
    setValidationError(null);
    resetAllMutations();
  }

  const usersQuery = useIamUsers(context, usersCursor, canManageUsers);
  const rolesQuery = useIamRoles(context, canViewRoles);
  const membershipsQuery = useIamMemberships(
    context,
    { cursor: membershipsCursor },
    canManageUsers && subTab === "users",
  );
  const companiesQuery = useIamCompanies(context, null, canManageUsers || canManageOrg);
  const mbrBranchesQuery = useIamBranches(
    context,
    { companyId: mbrCompanyId || context?.companyId },
    canManageUsers && subTab === "users" && mbrScope === "BRANCH",
  );
  const orgBranchesQuery = useIamBranches(
    context,
    { companyId: brCompanyId || context?.companyId },
    canManageOrg && subTab === "org",
  );
  const sessionsQuery = useIamSessions(
    context,
    { cursor: sessionsCursor },
    canManageUsers && isTenantWide && subTab === "sessions",
  );

  if (!context || !identity) return null;

  if (!canManage) {
    return (
      <section role="alert" className="clz-card">
        <h2 className="serif-heading">Acesso à administração IAM restrito</h2>
        <p>
          Seu vínculo atual ({identity.activeContext.roleCode}) não possui permissão{" "}
          <code>users.manage</code> em escopo de empresa ou tenant.
        </p>
      </section>
    );
  }

  const users = usersQuery.data?.items ?? [];
  const roles = rolesQuery.data?.items ?? [];
  const memberships = membershipsQuery.data?.items ?? [];
  const companies = companiesQuery.data?.items ?? [];
  const mbrBranches = mbrBranchesQuery.data?.items ?? [];
  const orgBranches = orgBranchesQuery.data?.items ?? [];
  const sessions = sessionsQuery.data?.items ?? [];

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);
    setNotice(null);

    const parsed = createUserSchema.safeParse({
      email: userEmail,
      displayName: userDisplayName,
      password: userPassword,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Dados do usuário inválidos.");
      return;
    }

    const snapshot = { ...context! };
    try {
      await createUserMut.mutateAsync({
        idempotencyKey: userKey,
        payload: {
          email: parsed.data.email,
          displayName: parsed.data.displayName,
          password: parsed.data.password,
          explanationLevel: parsed.data.explanationLevel,
          locale: "pt-BR",
        },
      });
      if (!isSameContext(snapshot)) return;
      setUserEmail("");
      setUserDisplayName("");
      setUserPassword("");
      setUserKey(createIdempotencyKey("iam-usr"));
      setNotice("Usuário criado com sucesso.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleToggleUserActive(userId: string, currentlyActive: boolean) {
    setValidationError(null);
    setNotice(null);
    const snapshot = { ...context! };
    try {
      await updateUserMut.mutateAsync({
        userId,
        idempotencyKey: createIdempotencyKey("iam-usr-upd"),
        payload: { isActive: !currentlyActive },
      });
      if (!isSameContext(snapshot)) return;
      setNotice(currentlyActive ? "Usuário desativado." : "Usuário reativado.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTargetId) return;
    setValidationError(null);
    setNotice(null);

    const parsed = adminResetPasswordSchema.safeParse({ newPassword: resetPasswordValue });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Nova senha inválida.");
      return;
    }

    const snapshot = { ...context! };
    try {
      await resetPwdMut.mutateAsync({
        userId: resetTargetId,
        idempotencyKey: resetKey,
        payload: { newPassword: parsed.data.newPassword },
      });
      if (!isSameContext(snapshot)) return;
      setResetTargetId(null);
      setResetPasswordValue("");
      setResetKey(createIdempotencyKey("iam-rst"));
      setNotice("Senha provisória redefinida e sessões do usuário revogadas.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleCreateMembership(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);
    setNotice(null);

    const parsed = createMembershipSchema.safeParse({
      userId: mbrUserId,
      roleId: mbrRoleId,
      scope: mbrScope,
      companyId: mbrScope === "TENANT" ? "" : mbrCompanyId,
      branchId: mbrScope === "BRANCH" ? mbrBranchId : "",
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Dados do vínculo inválidos.");
      return;
    }

    const snapshot = { ...context! };
    try {
      await createMbrMut.mutateAsync({
        idempotencyKey: mbrKey,
        payload: {
          userId: parsed.data.userId,
          roleId: parsed.data.roleId,
          scope: parsed.data.scope,
          companyId: parsed.data.scope === "TENANT" ? null : parsed.data.companyId,
          branchId: parsed.data.scope === "BRANCH" ? parsed.data.branchId : null,
        },
      });
      if (!isSameContext(snapshot)) return;
      setMbrKey(createIdempotencyKey("iam-mbr"));
      setNotice("Vínculo (membership) criado com sucesso.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleToggleMembershipActive(membershipId: string, currentlyActive: boolean) {
    setValidationError(null);
    setNotice(null);
    const snapshot = { ...context! };
    try {
      await updateMbrMut.mutateAsync({
        membershipId,
        idempotencyKey: createIdempotencyKey("iam-mbr-upd"),
        payload: { isActive: !currentlyActive },
      });
      if (!isSameContext(snapshot)) return;
      setNotice(currentlyActive ? "Vínculo desativado." : "Vínculo reativado.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleCreateCompany(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);
    setNotice(null);

    const parsed = createCompanySchema.safeParse({
      legalName: compLegalName,
      tradeName: compTradeName,
      taxId: compTaxId,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Dados da empresa inválidos.");
      return;
    }

    const snapshot = { ...context! };
    try {
      await createCompMut.mutateAsync({
        idempotencyKey: compKey,
        payload: {
          legalName: parsed.data.legalName,
          tradeName: parsed.data.tradeName || null,
          taxId: parsed.data.taxId,
          timezone: parsed.data.timezone,
        },
      });
      if (!isSameContext(snapshot)) return;
      setCompLegalName("");
      setCompTradeName("");
      setCompTaxId("");
      setCompKey(createIdempotencyKey("iam-comp"));
      setNotice("Empresa criada com sucesso.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleToggleCompanyStatus(companyId: string, currentStatus: CompanyStatus) {
    setValidationError(null);
    setNotice(null);
    const nextStatus: CompanyStatus = currentStatus === "ACTIVE" ? "ARCHIVED" : "ACTIVE";
    const snapshot = { ...context! };
    try {
      await updateCompMut.mutateAsync({
        companyId,
        idempotencyKey: createIdempotencyKey("iam-comp-upd"),
        payload: { status: nextStatus },
      });
      if (!isSameContext(snapshot)) return;
      setNotice(nextStatus === "ARCHIVED" ? "Empresa arquivada." : "Empresa reativada.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleCreateBranch(e: React.FormEvent) {
    e.preventDefault();
    setValidationError(null);
    setNotice(null);

    const parsed = createBranchSchema.safeParse({
      companyId: brCompanyId,
      code: brCode,
      name: brName,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Dados da filial inválidos.");
      return;
    }

    const snapshot = { ...context! };
    try {
      await createBrMut.mutateAsync({
        idempotencyKey: brKey,
        payload: {
          companyId: parsed.data.companyId,
          code: parsed.data.code,
          name: parsed.data.name,
        },
      });
      if (!isSameContext(snapshot)) return;
      setBrCode("");
      setBrName("");
      setBrKey(createIdempotencyKey("iam-br"));
      setNotice("Filial criada com sucesso.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleToggleBranchStatus(branchId: string, currentStatus: CompanyStatus) {
    setValidationError(null);
    setNotice(null);
    const nextStatus: CompanyStatus = currentStatus === "ACTIVE" ? "ARCHIVED" : "ACTIVE";
    const snapshot = { ...context! };
    try {
      await updateBrMut.mutateAsync({
        branchId,
        idempotencyKey: createIdempotencyKey("iam-br-upd"),
        payload: { status: nextStatus },
      });
      if (!isSameContext(snapshot)) return;
      setNotice(nextStatus === "ARCHIVED" ? "Filial arquivada." : "Filial reativada.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  async function handleRevokeSession(sessionId: string) {
    setValidationError(null);
    setNotice(null);
    const snapshot = { ...context! };
    try {
      const res = await revokeSessionMut.mutateAsync({
        sessionId,
        idempotencyKey: createIdempotencyKey("iam-ses-rev"),
      });
      if (!isSameContext(snapshot)) return;
      if (res.wasCurrentSession && onCurrentSessionRevoked) {
        onCurrentSessionRevoked();
        return;
      }
      setNotice("Sessão revogada.");
    } catch {
      // Exibido via ProblemAlert
    }
  }

  const combinedError =
    usersQuery.error ??
    rolesQuery.error ??
    membershipsQuery.error ??
    companiesQuery.error ??
    mbrBranchesQuery.error ??
    orgBranchesQuery.error ??
    sessionsQuery.error ??
    createUserMut.error ??
    updateUserMut.error ??
    resetPwdMut.error ??
    createMbrMut.error ??
    updateMbrMut.error ??
    createCompMut.error ??
    updateCompMut.error ??
    createBrMut.error ??
    updateBrMut.error ??
    revokeSessionMut.error;

  return (
    <div className="clz-workspace">
      <div className="clz-workspace-header">
        <div>
          <h1 className="serif-heading" style={{ margin: 0 }}>
            Administração IAM
          </h1>
          <p className="clz-muted" style={{ margin: "0.25rem 0 0" }}>
            Usuários, vínculos multiempresa, filiais, papéis e sessões • Escopo:{" "}
            {isTenantWide ? "TENANT" : "EMPRESA"}
          </p>
        </div>
      </div>

      {notice ? (
        <div role="status" className="clz-alert clz-alert-success">
          {notice}
        </div>
      ) : null}
      {validationError ? (
        <div role="alert" className="clz-alert clz-alert-error">
          {validationError}
        </div>
      ) : null}
      <ProblemAlert error={combinedError} />

      <div className="clz-tabs" role="tablist" aria-label="Seções IAM">
        {canManageUsers ? (
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "users"}
            className={`clz-tab ${subTab === "users" ? "is-active" : ""}`}
            onClick={() => switchSubTab("users")}
          >
            Usuários & Acessos
          </button>
        ) : null}
        {canManageOrg ? (
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "org"}
            className={`clz-tab ${subTab === "org" ? "is-active" : ""}`}
            onClick={() => switchSubTab("org")}
          >
            Empresas & Filiais
          </button>
        ) : null}
        {canViewRoles ? (
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "roles"}
            className={`clz-tab ${subTab === "roles" ? "is-active" : ""}`}
            onClick={() => switchSubTab("roles")}
          >
            Papéis
          </button>
        ) : null}
        {canManageUsers ? (
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "sessions"}
            className={`clz-tab ${subTab === "sessions" ? "is-active" : ""}`}
            onClick={() => switchSubTab("sessions")}
          >
            Sessões Ativas
          </button>
        ) : null}
      </div>

      {subTab === "users" && canManageUsers ? (
        <div className="clz-workspace">
          {isTenantWide ? (
            <section className="clz-card" aria-label="Criar usuário">
              <h2 className="serif-heading" style={{ marginTop: 0 }}>
                Novo usuário
              </h2>
              <form onSubmit={(e) => void handleCreateUser(e)} className="clz-form">
                <div className="clz-form-row-3">
                  <label className="clz-field">
                    <span>E-mail do usuário</span>
                    <input
                      type="email"
                      aria-label="E-mail do usuário"
                      value={userEmail}
                      onChange={(e) => {
                        setUserEmail(e.target.value);
                        setUserKey(createIdempotencyKey("iam-usr"));
                      }}
                      required
                    />
                  </label>
                  <label className="clz-field">
                    <span>Nome de exibição</span>
                    <input
                      type="text"
                      aria-label="Nome de exibição"
                      value={userDisplayName}
                      onChange={(e) => {
                        setUserDisplayName(e.target.value);
                        setUserKey(createIdempotencyKey("iam-usr"));
                      }}
                      required
                    />
                  </label>
                  <label className="clz-field">
                    <span>Senha inicial</span>
                    <input
                      type="password"
                      aria-label="Senha inicial"
                      value={userPassword}
                      onChange={(e) => {
                        setUserPassword(e.target.value);
                        setUserKey(createIdempotencyKey("iam-usr"));
                      }}
                      required
                    />
                  </label>
                </div>
                <div className="clz-modal-actions">
                  <button
                    type="submit"
                    className="clz-btn clz-btn-primary"
                    disabled={createUserMut.isPending}
                  >
                    {createUserMut.isPending ? "Criando..." : "Criar usuário"}
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          <section className="clz-card" aria-label="Lista de usuários">
            <h2 className="serif-heading" style={{ marginTop: 0 }}>
              Usuários ({users.length})
            </h2>
            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>E-mail</th>
                    <th>Status</th>
                    <th>Último login</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const isSelf = u.id === identity.user.id;
                    return (
                      <tr key={u.id}>
                        <td>
                          <strong>{u.displayName}</strong>
                        </td>
                        <td>{u.email}</td>
                        <td>
                          <span className={`clz-badge ${u.isActive ? "clz-badge-settled" : "clz-badge-cancelled"}`}>
                            {u.isActive ? "Ativo" : "Inativo"}
                          </span>
                        </td>
                        <td>{formatInstantManausPtBr(u.lastLoginAt)}</td>
                        <td>
                          {isTenantWide ? (
                            <div className="clz-action-bar">
                              <button
                                type="button"
                                className="clz-btn clz-btn-ghost"
                                disabled={(isSelf && u.isActive) || updateUserMut.isPending}
                                onClick={() => void handleToggleUserActive(u.id, u.isActive)}
                              >
                                {u.isActive ? "Desativar" : "Reativar"}
                              </button>
                              <button
                                type="button"
                                className="clz-btn clz-btn-ghost"
                                disabled={isSelf}
                                onClick={() => {
                                  setResetTargetId(u.id);
                                  setResetPasswordValue("");
                                  setResetKey(createIdempotencyKey("iam-rst"));
                                }}
                              >
                                Resetar senha
                              </button>
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {resetTargetId ? (
              <form onSubmit={(e) => void handleResetPassword(e)} className="clz-inline-panel" style={{ marginTop: "1rem" }}>
                <h3 style={{ marginTop: 0 }}>Redefinir senha do usuário</h3>
                <label className="clz-field">
                  <span>Nova senha provisória</span>
                  <input
                    type="password"
                    aria-label="Nova senha provisória"
                    value={resetPasswordValue}
                    onChange={(e) => {
                      setResetPasswordValue(e.target.value);
                      setResetKey(createIdempotencyKey("iam-rst"));
                    }}
                    required
                  />
                </label>
                <div className="clz-modal-actions">
                  <button
                    type="button"
                    className="clz-btn clz-btn-ghost"
                    onClick={() => setResetTargetId(null)}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="clz-btn clz-btn-danger"
                    disabled={resetPwdMut.isPending}
                  >
                    {resetPwdMut.isPending ? "Redefinindo..." : "Confirmar reset"}
                  </button>
                </div>
              </form>
            ) : null}

            <div className="clz-pagination">
              <button
                type="button"
                className="clz-btn clz-btn-ghost"
                disabled={usersHistory.length === 0 || usersQuery.isFetching}
                onClick={() => {
                  const prev = usersHistory[usersHistory.length - 1];
                  setUsersHistory((h) => h.slice(0, -1));
                  setUsersCursor(prev || null);
                }}
              >
                Página anterior
              </button>
              <button
                type="button"
                className="clz-btn clz-btn-ghost"
                disabled={!usersQuery.data?.pageInfo.hasNextPage || usersQuery.isFetching}
                onClick={() => {
                  const next = usersQuery.data?.pageInfo.nextCursor;
                  if (!next) return;
                  setUsersHistory((h) => [...h, usersCursor ?? ""]);
                  setUsersCursor(next);
                }}
              >
                Próxima página
              </button>
            </div>
          </section>

          <section className="clz-card" aria-label="Vínculos (Memberships)">
            <h2 className="serif-heading" style={{ marginTop: 0 }}>
              Vínculos (Memberships)
            </h2>
            <form onSubmit={(e) => void handleCreateMembership(e)} className="clz-form" style={{ marginBottom: "1rem" }}>
              <div className="clz-form-row-3">
                <label className="clz-field">
                  <span>Usuário</span>
                  <select
                    aria-label="Usuário do vínculo"
                    value={mbrUserId}
                    onChange={(e) => {
                      setMbrUserId(e.target.value);
                      setMbrKey(createIdempotencyKey("iam-mbr"));
                    }}
                    required
                  >
                    <option value="">Selecione...</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName} ({u.email})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="clz-field">
                  <span>Papel</span>
                  <select
                    aria-label="Papel do vínculo"
                    value={mbrRoleId}
                    onChange={(e) => {
                      setMbrRoleId(e.target.value);
                      setMbrKey(createIdempotencyKey("iam-mbr"));
                    }}
                    required
                  >
                    <option value="">Selecione...</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} — {r.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="clz-field">
                  <span>Escopo</span>
                  <select
                    aria-label="Escopo do vínculo"
                    value={mbrScope}
                    onChange={(e) => {
                      setMbrScope(e.target.value as MembershipScope);
                      setMbrBranchId("");
                      setMbrKey(createIdempotencyKey("iam-mbr"));
                    }}
                  >
                    {isTenantWide ? <option value="TENANT">TENANT</option> : null}
                    <option value="COMPANY">COMPANY</option>
                    <option value="BRANCH">BRANCH</option>
                  </select>
                </label>
              </div>

              {mbrScope !== "TENANT" ? (
                <div className="clz-form-row">
                  <label className="clz-field">
                    <span>Empresa do vínculo</span>
                    <select
                      aria-label="Empresa do vínculo"
                      value={mbrCompanyId}
                      onChange={(e) => {
                        setMbrCompanyId(e.target.value);
                        setMbrBranchId("");
                        setMbrKey(createIdempotencyKey("iam-mbr"));
                      }}
                    >
                      <option value="">Selecione...</option>
                      {companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.tradeName || c.legalName}
                        </option>
                      ))}
                    </select>
                  </label>

                  {mbrScope === "BRANCH" ? (
                    <label className="clz-field">
                      <span>Filial do vínculo</span>
                      <select
                        aria-label="Filial do vínculo"
                        value={mbrBranchId}
                        onChange={(e) => {
                          setMbrBranchId(e.target.value);
                          setMbrKey(createIdempotencyKey("iam-mbr"));
                        }}
                      >
                        <option value="">Selecione...</option>
                        {mbrBranches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.code} — {b.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>
              ) : null}

              <div className="clz-modal-actions">
                <button
                  type="submit"
                  className="clz-btn clz-btn-primary"
                  disabled={createMbrMut.isPending}
                >
                  {createMbrMut.isPending ? "Vinculando..." : "Adicionar vínculo"}
                </button>
              </div>
            </form>

            <div className="clz-table-wrap">
              <table className="clz-table">
                <thead>
                  <tr>
                    <th>Usuário</th>
                    <th>Papel</th>
                    <th>Escopo</th>
                    <th>Empresa / Filial</th>
                    <th>Status</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {memberships.map((m) => (
                    <tr key={m.id}>
                      <td>{m.userDisplayName}</td>
                      <td>{m.roleCode}</td>
                      <td>{m.scope}</td>
                      <td>
                        {m.companyName ?? "Todo o Tenant"}
                        {m.branchName ? ` / ${m.branchName}` : ""}
                      </td>
                      <td>{m.isActive ? "Ativo" : "Inativo"}</td>
                      <td>
                        <button
                          type="button"
                          className="clz-btn clz-btn-ghost"
                          disabled={updateMbrMut.isPending}
                          onClick={() => void handleToggleMembershipActive(m.id, m.isActive)}
                        >
                          {m.isActive ? "Desativar vínculo" : "Reativar vínculo"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="clz-pagination">
              <button
                type="button"
                className="clz-btn clz-btn-ghost"
                disabled={membershipsHistory.length === 0 || membershipsQuery.isFetching}
                onClick={() => {
                  const prev = membershipsHistory[membershipsHistory.length - 1];
                  setMembershipsHistory((h) => h.slice(0, -1));
                  setMembershipsCursor(prev || null);
                }}
              >
                Página anterior
              </button>
              <button
                type="button"
                className="clz-btn clz-btn-ghost"
                disabled={!membershipsQuery.data?.pageInfo.hasNextPage || membershipsQuery.isFetching}
                onClick={() => {
                  const next = membershipsQuery.data?.pageInfo.nextCursor;
                  if (!next) return;
                  setMembershipsHistory((h) => [...h, membershipsCursor ?? ""]);
                  setMembershipsCursor(next);
                }}
              >
                Próxima página
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {subTab === "org" && canManageOrg ? (
        <div className="clz-workspace">
          <section className="clz-card" aria-label="Empresas">
            <h2 className="serif-heading" style={{ marginTop: 0 }}>
              Empresas ({companies.length})
            </h2>
            {canManageCompanies ? (
              <form onSubmit={(e) => void handleCreateCompany(e)} className="clz-form" style={{ marginBottom: "1rem" }}>
                <div className="clz-form-row-3">
                  <label className="clz-field">
                    <span>Razão social</span>
                    <input
                      type="text"
                      aria-label="Razão social da empresa"
                      value={compLegalName}
                      onChange={(e) => {
                        setCompLegalName(e.target.value);
                        setCompKey(createIdempotencyKey("iam-comp"));
                      }}
                      required
                    />
                  </label>
                  <label className="clz-field">
                    <span>Nome fantasia</span>
                    <input
                      type="text"
                      aria-label="Nome fantasia da empresa"
                      value={compTradeName}
                      onChange={(e) => {
                        setCompTradeName(e.target.value);
                        setCompKey(createIdempotencyKey("iam-comp"));
                      }}
                    />
                  </label>
                  <label className="clz-field">
                    <span>CNPJ</span>
                    <input
                      type="text"
                      aria-label="CNPJ da empresa"
                      value={compTaxId}
                      onChange={(e) => {
                        setCompTaxId(e.target.value);
                        setCompKey(createIdempotencyKey("iam-comp"));
                      }}
                      required
                    />
                  </label>
                </div>
                <div className="clz-modal-actions">
                  <button
                    type="submit"
                    className="clz-btn clz-btn-primary"
                    disabled={createCompMut.isPending}
                  >
                    {createCompMut.isPending ? "Cadastrando..." : "Cadastrar empresa"}
                  </button>
                </div>
              </form>
            ) : null}

            <ul className="clz-list">
              {companies.map((c) => (
                <li key={c.id} className="clz-list-item">
                  <span>
                    <strong>{c.tradeName || c.legalName}</strong> ({c.taxId}) — {c.timezone}
                  </span>
                  <div className="clz-action-bar">
                    <span className="clz-badge">{c.status}</span>
                    {canManageCompanies ? (
                      <button
                        type="button"
                        className="clz-btn clz-btn-ghost"
                        disabled={updateCompMut.isPending}
                        onClick={() => void handleToggleCompanyStatus(c.id, c.status)}
                      >
                        {c.status === "ACTIVE" ? "Arquivar empresa" : "Reativar empresa"}
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="clz-card" aria-label="Filiais">
            <h2 className="serif-heading" style={{ marginTop: 0 }}>
              Filiais ({orgBranches.length})
            </h2>
            <form onSubmit={(e) => void handleCreateBranch(e)} className="clz-form" style={{ marginBottom: "1rem" }}>
              <div className="clz-form-row-3">
                <label className="clz-field">
                  <span>Empresa</span>
                  <select
                    aria-label="Empresa da filial"
                    value={brCompanyId}
                    onChange={(e) => {
                      setBrCompanyId(e.target.value);
                      setBrKey(createIdempotencyKey("iam-br"));
                    }}
                    required
                  >
                    <option value="">Selecione...</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.tradeName || c.legalName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="clz-field">
                  <span>Código da filial</span>
                  <input
                    type="text"
                    aria-label="Código da filial"
                    value={brCode}
                    onChange={(e) => {
                      setBrCode(e.target.value);
                      setBrKey(createIdempotencyKey("iam-br"));
                    }}
                    required
                  />
                </label>
                <label className="clz-field">
                  <span>Nome da filial</span>
                  <input
                    type="text"
                    aria-label="Nome da filial"
                    value={brName}
                    onChange={(e) => {
                      setBrName(e.target.value);
                      setBrKey(createIdempotencyKey("iam-br"));
                    }}
                    required
                  />
                </label>
              </div>
              <div className="clz-modal-actions">
                <button
                  type="submit"
                  className="clz-btn clz-btn-primary"
                  disabled={createBrMut.isPending}
                >
                  {createBrMut.isPending ? "Cadastrando..." : "Cadastrar filial"}
                </button>
              </div>
            </form>

            <ul className="clz-list">
              {orgBranches.map((b) => (
                <li key={b.id} className="clz-list-item">
                  <span>
                    <strong>{b.code}</strong> — {b.name}
                  </span>
                  <div className="clz-action-bar">
                    <span className="clz-badge">{b.status}</span>
                    <button
                      type="button"
                      className="clz-btn clz-btn-ghost"
                      disabled={updateBrMut.isPending}
                      onClick={() => void handleToggleBranchStatus(b.id, b.status)}
                    >
                      {b.status === "ACTIVE" ? "Arquivar filial" : "Reativar filial"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}

      {subTab === "roles" && canViewRoles ? (
        <section className="clz-card" aria-label="Catálogo de papéis">
          <h2 className="serif-heading" style={{ marginTop: 0 }}>
            Papéis e Permissões Efetivas ({roles.length})
          </h2>
          <div className="clz-table-wrap">
            <table className="clz-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Nome</th>
                  <th>Sistema</th>
                  <th>Permissões efetivas</th>
                </tr>
              </thead>
              <tbody>
                {roles.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.code}</strong>
                    </td>
                    <td>{r.name}</td>
                    <td>{r.isSystem ? "Sim" : "Não"}</td>
                    <td>{r.effectivePermissions.join(", ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {subTab === "sessions" && canManageUsers ? (
        <section className="clz-card" aria-label="Sessões ativas do tenant">
          <h2 className="serif-heading" style={{ marginTop: 0 }}>
            Sessões Ativas
          </h2>
          {!isTenantWide ? (
            <p className="clz-muted">
              A gestão global de sessões do tenant requer vínculo de escopo <code>TENANT</code>.
            </p>
          ) : sessionsQuery.isLoading ? (
            <p>Carregando sessões...</p>
          ) : (
            <>
              <ul className="clz-list">
                {sessions.map((s) => (
                  <li key={s.id} className="clz-list-item">
                    <div>
                      <strong>{s.userDisplayName || s.userEmail || s.userId}</strong>{" "}
                      {s.isCurrent ? (
                        <span className="clz-badge clz-badge-settled" style={{ marginLeft: "0.35rem" }}>
                          Sessão atual
                        </span>
                      ) : null}
                      <span className="clz-badge" style={{ marginLeft: "0.35rem" }}>
                        {s.status}
                      </span>
                      <div className="clz-muted">
                        Origem: {s.authenticationSource} • Expira:{" "}
                        {formatInstantManausPtBr(s.expiresAt)}
                      </div>
                    </div>
                    {s.status === "ACTIVE" ? (
                      <button
                        type="button"
                        className="clz-btn clz-btn-danger"
                        disabled={revokeSessionMut.isPending}
                        onClick={() => void handleRevokeSession(s.id)}
                      >
                        Revogar sessão
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <div className="clz-pagination">
                <button
                  type="button"
                  className="clz-btn clz-btn-ghost"
                  disabled={sessionsHistory.length === 0 || sessionsQuery.isFetching}
                  onClick={() => {
                    const prev = sessionsHistory[sessionsHistory.length - 1];
                    setSessionsHistory((h) => h.slice(0, -1));
                    setSessionsCursor(prev || null);
                  }}
                >
                  Página anterior
                </button>
                <button
                  type="button"
                  className="clz-btn clz-btn-ghost"
                  disabled={!sessionsQuery.data?.pageInfo.hasNextPage || sessionsQuery.isFetching}
                  onClick={() => {
                    const next = sessionsQuery.data?.pageInfo.nextCursor;
                    if (!next) return;
                    setSessionsHistory((h) => [...h, sessionsCursor ?? ""]);
                    setSessionsCursor(next);
                  }}
                >
                  Próxima página
                </button>
              </div>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
