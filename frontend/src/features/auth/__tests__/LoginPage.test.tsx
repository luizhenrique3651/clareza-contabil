import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_ID = "22222222-2222-2222-2222-222222222222";

const AUTHENTICATED_IDENTITY: IdentitySummary = {
  user: {
    id: "99999999-9999-9999-9999-999999999999",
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
      id: COMPANY_ID,
      tenantId: TENANT_ID,
      legalName: "Mourão Serviços Ltda",
      tradeName: "Mourão Serviços",
      taxId: "12345678000190",
      roleCode: "ADMIN",
    },
  ],
  branches: [],
  activeContext: {
    tenantId: TENANT_ID,
    tenantName: "Grupo Mourão",
    companyId: COMPANY_ID,
    companyTradeName: "Mourão Serviços",
    branchId: null,
    branchName: null,
    roleCode: "ADMIN",
    tenantWideAccess: true,
    allowedCompanyIds: [COMPANY_ID],
    allowedBranchIds: [],
    permissions: ["financial.view"],
  },
  requiresSelection: false,
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("LoginPage e Logout (POST /api/v1/auth/login & /logout)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("exibe LoginPage em 401, bloqueia duplo submit e entra no workspace ao autenticar", async () => {
    let authenticated = false;
    let loginCalls = 0;
    let resolveLogin!: (res: Response) => void;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        if (!authenticated) {
          return jsonResponse(
            {
              type: "https://clareza.example/problems/unauthorized",
              title: "Não autenticado",
              status: 401,
              detail: "Sessão ausente.",
              code: "UNAUTHORIZED",
            },
            401,
          );
        }
        return jsonResponse(AUTHENTICATED_IDENTITY);
      }
      if (url === "/api/v1/auth/login" && init?.method === "POST") {
        loginCalls += 1;
        return new Promise<Response>((resolve) => {
          resolveLogin = resolve;
        });
      }
      if (url === "/api/v1/financial-summary") {
        return jsonResponse({
          companyId: COMPANY_ID,
          branchId: null,
          referenceDateManaus: "2026-12-08",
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
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Acessar plataforma" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "admin@mourao.example" },
    });
    fireEvent.change(screen.getByLabelText("Senha"), {
      target: { value: "senha-teste-123" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(loginCalls).toBe(1));
    expect(screen.getByRole("button", { name: "Entrando..." })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Entrando..." }));
    expect(loginCalls).toBe(1);

    authenticated = true;
    resolveLogin(
      jsonResponse({
        authenticated: true,
        expiresAt: "2026-12-09T12:00:00Z",
        user: { id: "99999999-9999-9999-9999-999999999999", email: "admin@mourao.example", name: "Marina Mourão" },
      }),
    );

    expect(await screen.findByRole("heading", { name: "Workspace Financeiro" })).toBeInTheDocument();
  });

  it("exibe erro 401 INVALID_CREDENTIALS e erro 429 com Retry-After no login", async () => {
    let attempt = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return jsonResponse(
          {
            type: "https://clareza.example/problems/unauthorized",
            title: "Não autenticado",
            status: 401,
            detail: "Sessão ausente.",
            code: "UNAUTHORIZED",
          },
          401,
        );
      }
      if (url === "/api/v1/auth/login" && init?.method === "POST") {
        attempt += 1;
        if (attempt === 1) {
          return jsonResponse(
            {
              type: "https://clareza.example/problems/invalid-credentials",
              title: "Credenciais inválidas",
              status: 401,
              detail: "E-mail ou senha inválidos.",
              code: "INVALID_CREDENTIALS",
            },
            401,
          );
        }
        return jsonResponse(
          {
            type: "https://clareza.example/problems/rate-limit-exceeded",
            title: "Muitas requisições",
            status: 429,
            detail: "Muitas tentativas de login.",
            code: "RATE_LIMIT_EXCEEDED",
          },
          429,
          { "Retry-After": "45" },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    expect(await screen.findByRole("heading", { name: "Acessar plataforma" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "admin@mourao.example" },
    });
    fireEvent.change(screen.getByLabelText("Senha"), {
      target: { value: "errada" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText("INVALID_CREDENTIALS")).toBeInTheDocument();
    expect(screen.getByText("E-mail ou senha inválidos.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText("Limite de requisições atingido")).toBeInTheDocument();
    expect(screen.getByText("Aguarde 45 segundo(s) antes de tentar novamente.")).toBeInTheDocument();
  });

  it("executa logout (204 No Content), limpa safeNavigationStorage e retorna para LoginPage", async () => {
    let logoutCalled = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return jsonResponse(AUTHENTICATED_IDENTITY);
      }
      if (url === "/api/v1/auth/logout" && init?.method === "POST") {
        logoutCalled = true;
        return new Response(null, { status: 204 });
      }
      if (url === "/api/v1/financial-summary") {
        return jsonResponse({
          companyId: COMPANY_ID,
          branchId: null,
          referenceDateManaus: "2026-12-08",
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
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Workspace Financeiro" })).toBeInTheDocument();
    expect(window.localStorage.getItem("clareza.navigation.context.v1")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Sair" }));

    expect(await screen.findByRole("heading", { name: "Acessar plataforma" })).toBeInTheDocument();
    expect(logoutCalled).toBe(true);
    expect(window.localStorage.getItem("clareza.navigation.context.v1")).toBeNull();
  });
});
