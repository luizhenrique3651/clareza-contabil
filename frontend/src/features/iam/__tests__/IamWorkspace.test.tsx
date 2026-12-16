import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";
import type {
  IamBranchView,
  IamCompanyView,
  IamMembershipView,
  IamRoleView,
  IamUserView,
  UserSessionView,
} from "@/features/iam/types";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_A_ID = "22222222-2222-2222-2222-222222222222";
const COMPANY_B_ID = "33333333-3333-3333-3333-333333333333";
const BRANCH_ID = "44444444-4444-4444-4444-444444444444";
const SELF_USER_ID = "99999999-9999-9999-9999-999999999999";
const OTHER_USER_ID = "88888888-8888-8888-8888-888888888888";
const ROLE_ADMIN_ID = "r1111111-1111-1111-1111-111111111111";
const SESSION_CUR_ID = "s1111111-1111-1111-1111-111111111111";
const SESSION_OTHER_ID = "s2222222-2222-2222-2222-222222222222";

function makeIdentity(
  permissions: string[],
  overrides?: Partial<IdentitySummary["activeContext"]>,
): IdentitySummary {
  const companyId = overrides?.companyId ?? COMPANY_A_ID;
  return {
    user: {
      id: SELF_USER_ID,
      email: "admin@mourao.example",
      name: "Marina Mourão",
      status: "ACTIVE",
    },
    tenants: [
      {
        id: TENANT_ID,
        name: "Grupo Mourão",
        slug: "grupo-mourao",
        roleCode: "ADMIN",
        tenantWideAccess: true,
      },
    ],
    companies: [
      {
        id: COMPANY_A_ID,
        tenantId: TENANT_ID,
        legalName: "Mourão Serviços Ltda",
        tradeName: "Mourão Serviços",
        taxId: "12345678000190",
        roleCode: "ADMIN",
      },
      {
        id: COMPANY_B_ID,
        tenantId: TENANT_ID,
        legalName: "Mourão Comércio Ltda",
        tradeName: "Mourão Comércio",
        taxId: "98765432000110",
        roleCode: "ADMIN",
      },
    ],
    branches: [
      {
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        companyId: COMPANY_A_ID,
        name: "Matriz Manaus",
        code: "MAO-01",
        taxId: "12345678000190",
      },
    ],
    activeContext: {
      tenantId: TENANT_ID,
      tenantName: "Grupo Mourão",
      companyId,
      companyTradeName: companyId === COMPANY_A_ID ? "Mourão Serviços" : "Mourão Comércio",
      branchId: null,
      branchName: null,
      roleCode: "ADMIN",
      tenantWideAccess: true,
      allowedCompanyIds: [COMPANY_A_ID, COMPANY_B_ID],
      allowedBranchIds: [BRANCH_ID],
      permissions,
      ...overrides,
    },
    requiresSelection: false,
  };
}

const SELF_USER: IamUserView = {
  id: SELF_USER_ID,
  tenantId: TENANT_ID,
  email: "admin@mourao.example",
  displayName: "Marina Mourão",
  explanationLevel: "ESSENTIAL",
  locale: "pt-BR",
  isActive: true,
  lastLoginAt: "2026-12-16T10:00:00Z",
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

const OTHER_USER: IamUserView = {
  ...SELF_USER,
  id: OTHER_USER_ID,
  email: "analista@mourao.example",
  displayName: "Carlos Analista",
};

const ROLE_ADMIN: IamRoleView = {
  id: ROLE_ADMIN_ID,
  tenantId: TENANT_ID,
  code: "ADMIN",
  name: "Administrador",
  description: "Acesso administrativo",
  isSystem: true,
  permissions: ["users.manage"],
  effectivePermissions: ["users.manage"],
};

const COMPANY_A: IamCompanyView = {
  id: COMPANY_A_ID,
  tenantId: TENANT_ID,
  legalName: "Mourão Serviços Ltda",
  tradeName: "Mourão Serviços",
  taxId: "12345678000190",
  countryCode: "BR",
  currencyCode: "BRL",
  timezone: "America/Manaus",
  status: "ACTIVE",
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

const BRANCH_1: IamBranchView = {
  id: BRANCH_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_A_ID,
  code: "MAO-01",
  name: "Matriz Manaus",
  taxId: "12345678000190",
  status: "ACTIVE",
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

const MEMBERSHIP_1: IamMembershipView = {
  id: "m1111111-1111-1111-1111-111111111111",
  tenantId: TENANT_ID,
  userId: OTHER_USER_ID,
  userEmail: "analista@mourao.example",
  userDisplayName: "Carlos Analista",
  roleId: ROLE_ADMIN_ID,
  roleCode: "ADMIN",
  roleName: "Administrador",
  scope: "COMPANY",
  companyId: COMPANY_A_ID,
  companyName: "Mourão Serviços",
  branchId: null,
  branchName: null,
  isActive: true,
  startsAt: null,
  endsAt: null,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

const SESSION_CUR: UserSessionView = {
  id: SESSION_CUR_ID,
  tenantId: TENANT_ID,
  userId: SELF_USER_ID,
  userEmail: "admin@mourao.example",
  userDisplayName: "Marina Mourão",
  authenticationSource: "PASSWORD",
  userAgent: "Chrome Linux",
  isCurrent: true,
  status: "ACTIVE",
  createdAt: "2026-12-16T10:00:00Z",
  expiresAt: "2026-12-17T10:00:00Z",
  revokedAt: null,
};

const SESSION_OTHER: UserSessionView = {
  ...SESSION_CUR,
  id: SESSION_OTHER_ID,
  isCurrent: false,
  userAgent: "Firefox Windows",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockBaseFinancialUrls(url: string): Response | null {
  if (url === "/api/v1/financial-summary") {
    return jsonResponse({
      companyId: COMPANY_A_ID,
      branchId: null,
      referenceDateManaus: "2026-12-16",
      openPayables: "0.0000",
      overduePayables: "0.0000",
      settledPayables: "0.0000",
      openReceivables: "0.0000",
      overdueReceivables: "0.0000",
      settledReceivables: "0.0000",
      projectedNetBalance: "0.0000",
    });
  }
  if (
    url.startsWith("/api/v1/financial-records") ||
    url.startsWith("/api/v1/financial-parties") ||
    url.startsWith("/api/v1/financial-categories") ||
    url.startsWith("/api/v1/cost-centers") ||
    url.startsWith("/api/v1/financial-accounts")
  ) {
    return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
  }
  return null;
}

describe("IamWorkspace & MyAccountModal (CLZ-028)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("Minha Conta valida política de senha (<10 chars e >72 bytes UTF-8), altera senha e revoga sessões (própria -> LoginPage)", async () => {
    let loggedOut = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        if (loggedOut) {
          return jsonResponse({ status: 401, title: "Não autenticado", detail: "Sessão revogada", code: "UNAUTHORIZED", type: "about:blank" }, 401);
        }
        // Usuário BRANCH sem permissão users.manage ainda acessa Minha Conta
        return jsonResponse(
          makeIdentity(["financial.view"], {
            tenantWideAccess: false,
            allowedCompanyIds: [],
            branchId: BRANCH_ID,
            branchName: "Matriz Manaus",
          }),
        );
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;

      if (url === "/api/v1/me/password" && init?.method === "POST") {
        return jsonResponse({ changed: true, revokedSessionsCount: 1 });
      }
      if (url.startsWith("/api/v1/me/sessions") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          items: [SESSION_CUR, SESSION_OTHER],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === `/api/v1/me/sessions/${SESSION_OTHER_ID}/revoke` && init?.method === "POST") {
        return jsonResponse({
          id: SESSION_OTHER_ID,
          userId: SELF_USER_ID,
          revoked: true,
          revokedAt: "2026-12-16T12:00:00Z",
          wasCurrentSession: false,
        });
      }
      if (url === `/api/v1/me/sessions/${SESSION_CUR_ID}/revoke` && init?.method === "POST") {
        loggedOut = true;
        return jsonResponse({
          id: SESSION_CUR_ID,
          userId: SELF_USER_ID,
          revoked: true,
          revokedAt: "2026-12-16T12:01:00Z",
          wasCurrentSession: true,
        });
      }
      if (url === "/api/v1/auth/logout" && init?.method === "POST") {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    await screen.findByRole("button", { name: "Minha Conta" });
    expect(screen.queryByRole("tab", { name: "Administração IAM" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Minha Conta" }));
    const dialog = await screen.findByRole("dialog");

    // Rejeita < 10 chars
    fireEvent.change(within(dialog).getByLabelText("Senha atual"), { target: { value: "Atual12345" } });
    fireEvent.change(within(dialog).getByLabelText("Nova senha"), { target: { value: "Curta1" } });
    fireEvent.change(within(dialog).getByLabelText("Confirmar nova senha"), { target: { value: "Curta1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Atualizar senha" }));
    expect(await within(dialog).findByText("A senha deve ter no mínimo 10 caracteres.")).toBeInTheDocument();

    // Rejeita > 72 bytes UTF-8 (ex: 37 emojis/chars multibyte)
    const over72Bytes = "Á".repeat(37) + "a1"; // 37*2 + 2 = 76 bytes UTF-8
    fireEvent.change(within(dialog).getByLabelText("Nova senha"), { target: { value: over72Bytes } });
    fireEvent.change(within(dialog).getByLabelText("Confirmar nova senha"), { target: { value: over72Bytes } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Atualizar senha" }));
    expect(await within(dialog).findByText("A senha excede o limite de 72 bytes UTF-8.")).toBeInTheDocument();

    // Altera senha válida
    fireEvent.change(within(dialog).getByLabelText("Nova senha"), { target: { value: "NovaSenhaForte2026" } });
    fireEvent.change(within(dialog).getByLabelText("Confirmar nova senha"), { target: { value: "NovaSenhaForte2026" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Atualizar senha" }));
    expect(await within(dialog).findByText(/Outras sessões revogadas: 1/)).toBeInTheDocument();

    // Minhas Sessões: revoga outra sessão, depois revoga própria sessão -> volta para LoginPage
    fireEvent.click(within(dialog).getByRole("tab", { name: "Minhas Sessões" }));
    expect(await within(dialog).findByText("Sessão atual")).toBeInTheDocument();

    const revokeButtons = within(dialog).getAllByRole("button", { name: "Revogar" });
    fireEvent.click(revokeButtons[1]); // outra sessão
    expect(await within(dialog).findByText("Sessão revogada com sucesso.")).toBeInTheDocument();

    fireEvent.click(revokeButtons[0]); // própria sessão -> LoginPage
    expect(await screen.findByRole("heading", { name: "Acessar plataforma" })).toBeInTheDocument();
  });

  it("gerencia usuários, reset de senha, exibe 409 LAST_ADMIN_PROTECTED e cria empresas/filiais (TENANT)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["users.manage", "financial.view"]));
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;

      if (url.startsWith("/api/v1/iam/users") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          items: [SELF_USER, OTHER_USER],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === "/api/v1/iam/users" && init?.method === "POST") {
        return jsonResponse({ ...OTHER_USER, id: "77777777-7777-7777-7777-777777777777" }, 201);
      }
      if (url === `/api/v1/iam/users/${OTHER_USER_ID}` && init?.method === "PATCH") {
        return jsonResponse(
          {
            type: "https://clareza.example/problems/conflict",
            title: "Conflito",
            status: 409,
            detail: "Não é permitido desativar o último administrador do tenant.",
            code: "LAST_ADMIN_PROTECTED",
          },
          409,
        );
      }
      if (url === `/api/v1/iam/users/${OTHER_USER_ID}/reset-password` && init?.method === "POST") {
        return jsonResponse({ changed: true, revokedSessionsCount: 2 });
      }
      if (url.startsWith("/api/v1/iam/roles")) return jsonResponse({ items: [ROLE_ADMIN] });
      if (url.startsWith("/api/v1/iam/memberships")) {
        return jsonResponse({ items: [MEMBERSHIP_1], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/iam/companies") && (!init?.method || init.method === "GET")) {
        return jsonResponse({ items: [COMPANY_A], pageInfo: { limit: 50, hasNextPage: false, nextCursor: null } });
      }
      if (url === "/api/v1/iam/companies" && init?.method === "POST") {
        return jsonResponse(COMPANY_A, 201);
      }
      if (url.startsWith("/api/v1/iam/branches")) {
        return jsonResponse({ items: [BRANCH_1], pageInfo: { limit: 50, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/iam/sessions")) {
        return jsonResponse({ items: [SESSION_CUR], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Administração IAM" }));

    expect((await screen.findAllByText("Carlos Analista")).length).toBeGreaterThanOrEqual(1);

    const usersSection = screen.getByRole("region", { name: "Lista de usuários" });
    // Auto-desativação desabilitada para o próprio usuário
    const selfRow = within(usersSection).getByText("Marina Mourão").closest("tr")!;
    expect(within(selfRow).getByRole("button", { name: "Desativar" })).toBeDisabled();

    // Cria usuário
    fireEvent.change(screen.getByLabelText("E-mail do usuário"), { target: { value: "novo@mourao.example" } });
    fireEvent.change(screen.getByLabelText("Nome de exibição"), { target: { value: "Novo Usuário" } });
    fireEvent.change(screen.getByLabelText("Senha inicial"), { target: { value: "SenhaForte2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar usuário" }));
    expect(await screen.findByText("Usuário criado com sucesso.")).toBeInTheDocument();

    // 409 LAST_ADMIN_PROTECTED ao desativar Carlos Analista
    const otherRow = within(usersSection).getByText("Carlos Analista").closest("tr")!;
    fireEvent.click(within(otherRow).getByRole("button", { name: "Desativar" }));
    expect(await screen.findByText("LAST_ADMIN_PROTECTED")).toBeInTheDocument();

    // Resetar senha
    fireEvent.click(within(otherRow).getByRole("button", { name: "Resetar senha" }));
    fireEvent.change(screen.getByLabelText("Nova senha provisória"), { target: { value: "ResetForte2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar reset" }));
    expect(await screen.findByText(/Senha provisória redefinida/)).toBeInTheDocument();

    // Empresas & Filiais: tenantWideAccess exibe Cadastrar empresa
    fireEvent.click(screen.getByRole("tab", { name: "Empresas & Filiais" }));
    expect(await screen.findByRole("button", { name: "Cadastrar empresa" })).toBeInTheDocument();
  });

  it("restringe escopo COMPANY (oculta TENANT e criação de empresa), exibe 403 PRIVILEGE_ESCALATION_FORBIDDEN e reseta ao trocar empresa", async () => {
    let activeCompany = COMPANY_A_ID;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url === "/api/v1/me") {
        activeCompany = headers["X-Clareza-Company-Id"] || activeCompany;
        return jsonResponse(
          makeIdentity(["users.manage", "financial.view"], {
            companyId: activeCompany,
            tenantWideAccess: false,
            allowedCompanyIds: [COMPANY_A_ID, COMPANY_B_ID],
          }),
        );
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;
      if (url.startsWith("/api/v1/iam/users")) {
        return jsonResponse({ items: [OTHER_USER], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/iam/roles")) return jsonResponse({ items: [ROLE_ADMIN] });
      if (url === "/api/v1/iam/memberships" && init?.method === "POST") {
        return jsonResponse(
          {
            type: "https://clareza.example/problems/forbidden",
            title: "Proibido",
            status: 403,
            detail: "Escalonamento de privilégio não permitido.",
            code: "PRIVILEGE_ESCALATION_FORBIDDEN",
          },
          403,
        );
      }
      if (url.startsWith("/api/v1/iam/memberships")) {
        return jsonResponse({ items: [MEMBERSHIP_1], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/iam/companies")) {
        return jsonResponse({ items: [COMPANY_A], pageInfo: { limit: 50, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/iam/branches")) {
        return jsonResponse({ items: [BRANCH_1], pageInfo: { limit: 50, hasNextPage: false, nextCursor: null } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Administração IAM" }));

    const scopeSelect = await screen.findByLabelText("Escopo do vínculo");
    expect(within(scopeSelect).queryByRole("option", { name: "TENANT" })).not.toBeInTheDocument();
    await screen.findByRole("option", { name: /Carlos Analista/ });
    await screen.findByRole("option", { name: /ADMIN — Administrador/ });

    // Tenta criar membership -> 403 PRIVILEGE_ESCALATION_FORBIDDEN
    fireEvent.change(screen.getByLabelText("Usuário do vínculo"), { target: { value: OTHER_USER_ID } });
    fireEvent.change(screen.getByLabelText("Papel do vínculo"), { target: { value: ROLE_ADMIN_ID } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar vínculo" }));
    expect(await screen.findByText("PRIVILEGE_ESCALATION_FORBIDDEN")).toBeInTheDocument();

    // Aba Empresas & Filiais não mostra Cadastrar empresa para escopo COMPANY
    fireEvent.click(screen.getByRole("tab", { name: "Empresas & Filiais" }));
    await screen.findByRole("button", { name: "Cadastrar filial" });
    expect(screen.queryByRole("button", { name: "Cadastrar empresa" })).not.toBeInTheDocument();

    // Troca de empresa limpa erro anterior
    fireEvent.change(screen.getByLabelText("Empresa ativa"), { target: { value: COMPANY_B_ID } });
    await waitFor(() => {
      expect(screen.queryByText("PRIVILEGE_ESCALATION_FORBIDDEN")).not.toBeInTheDocument();
    });
  });

  it("exibe Papéis, revoga própria sessão em Sessões Ativas voltando ao LoginPage e redireciona aba IAM órfã", async () => {
    let loggedOut = false;
    let activeCompany = COMPANY_A_ID;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url === "/api/v1/me") {
        if (loggedOut) {
          return jsonResponse({ status: 401, title: "Não autenticado", detail: "Sessão revogada", code: "UNAUTHORIZED", type: "about:blank" }, 401);
        }
        activeCompany = headers["X-Clareza-Company-Id"] || activeCompany;
        const perms = activeCompany === COMPANY_A_ID ? ["users.manage", "financial.view"] : ["financial.view"];
        return jsonResponse(makeIdentity(perms, { companyId: activeCompany }));
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;
      if (url.startsWith("/api/v1/iam/users")) {
        return jsonResponse({ items: [SELF_USER], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/iam/roles")) return jsonResponse({ items: [ROLE_ADMIN] });
      if (url.startsWith("/api/v1/iam/memberships")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/iam/companies")) {
        return jsonResponse({ items: [COMPANY_A], pageInfo: { limit: 50, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/iam/sessions") && (!init?.method || init.method === "GET")) {
        return jsonResponse({ items: [SESSION_CUR], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url === `/api/v1/iam/sessions/${SESSION_CUR_ID}/revoke` && init?.method === "POST") {
        loggedOut = true;
        return jsonResponse({
          id: SESSION_CUR_ID,
          userId: SELF_USER_ID,
          revoked: true,
          revokedAt: "2026-12-16T12:05:00Z",
          wasCurrentSession: true,
        });
      }
      if (url === "/api/v1/auth/logout" && init?.method === "POST") {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Administração IAM" }));

    // Sub-aba Papéis
    fireEvent.click(await screen.findByRole("tab", { name: "Papéis" }));
    expect(await screen.findByText("users.manage")).toBeInTheDocument();

    // Troca para Empresa B sem users.manage -> redireciona para Workspace Financeiro
    fireEvent.change(screen.getByLabelText("Empresa ativa"), { target: { value: COMPANY_B_ID } });
    expect(await screen.findByRole("heading", { name: "Workspace Financeiro" })).toBeInTheDocument();

    // Volta para Empresa A, abre Administração IAM -> Sessões Ativas -> revoga própria sessão -> LoginPage
    fireEvent.change(screen.getByLabelText("Empresa ativa"), { target: { value: COMPANY_A_ID } });
    fireEvent.click(await screen.findByRole("tab", { name: "Administração IAM" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Sessões Ativas" }));
    expect(await screen.findByText("Sessão atual")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Revogar sessão" }));
    expect(await screen.findByRole("heading", { name: "Acessar plataforma" })).toBeInTheDocument();
  });
});
