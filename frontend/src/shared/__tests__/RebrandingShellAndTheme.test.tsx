import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";
import { applyInitialTheme } from "@/shared/theme/ThemeContext";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_ID = "22222222-2222-2222-2222-222222222222";

function buildIdentity(permissions: string[]): IdentitySummary {
  return {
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
      permissions,
    },
    requiresSelection: false,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockAuthenticatedFetch(permissions: string[]) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "/api/v1/me") {
      return jsonResponse(buildIdentity(permissions));
    }
    if (url.startsWith("/api/v1/financial-summary")) {
      return jsonResponse({
        referenceDateManaus: "2026-12-17",
        openPayables: "1000.0000",
        overduePayables: "0.0000",
        openReceivables: "2500.0000",
        overdueReceivables: "0.0000",
        settledPayables: "500.0000",
        settledReceivables: "1500.0000",
        projectedNetBalance: "1500.0000",
      });
    }
    if (url.startsWith("/api/v1/financial-records")) {
      return jsonResponse({ items: [], nextCursor: null });
    }
    if (
      url.startsWith("/api/v1/financial-parties") ||
      url.startsWith("/api/v1/financial-categories") ||
      url.startsWith("/api/v1/cost-centers") ||
      url.startsWith("/api/v1/financial-accounts")
    ) {
      return jsonResponse({ items: [], nextCursor: null });
    }
    return jsonResponse({ items: [], nextCursor: null });
  });
}

describe("Rebranding Executivo, Tema Claro/Escuro Zero-Trust e Sidebar Responsiva", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it("aplica tema inicial sincronamente via applyInitialTheme antes da montagem", () => {
    window.localStorage.setItem("clareza.ui.theme.v1", "dark");
    expect(applyInitialTheme()).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");

    window.localStorage.setItem("clareza.ui.theme.v1", "invalid-value");
    expect(applyInitialTheme()).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("exibe aria-busy=true no estado de carregamento inicial e usa logo oficial framed", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const { container } = render(<App />);
    expect(screen.getByRole("main")).toHaveAttribute("aria-busy", "true");
    const brandImg = container.querySelector("img.clz-brand-mark-framed");
    expect(brandImg).not.toBeNull();
    expect(brandImg).toHaveAttribute("src", "/brand/Mourao_Logo_Fundo_Original.png");
  });

  it("alterna tema Claro/Escuro no dataset.theme e rejeita valores adulterados no localStorage", async () => {
    window.localStorage.setItem("clareza.ui.theme.v1", "hacked-admin-theme");
    mockAuthenticatedFetch(["financial.view"]);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Workspace Financeiro" })).toBeInTheDocument();
    });

    expect(document.documentElement.dataset.theme).toBe("light");

    const toggleBtn = screen.getByRole("button", {
      name: "Tema atual: Claro. Clique para alternar para escuro",
    });
    expect(toggleBtn).toHaveTextContent("Claro");
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggleBtn);

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(window.localStorage.getItem("clareza.ui.theme.v1")).toBe("dark");

    const toggleBackBtn = screen.getByRole("button", {
      name: "Tema atual: Escuro. Clique para alternar para claro",
    });
    expect(toggleBackBtn).toHaveTextContent("Escuro");
    expect(toggleBackBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggleBackBtn);

    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(window.localStorage.getItem("clareza.ui.theme.v1")).toBe("light");
  });

  it("oculta Administração IAM na sidebar sem users.manage e exibe quando autorizado", async () => {
    mockAuthenticatedFetch(["financial.view"]);
    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Workspace Financeiro" })).toBeInTheDocument();
    });

    const sidebar = screen.getByLabelText("Navegação principal");
    const brandImg = sidebar.querySelector("img.clz-brand-mark");
    expect(brandImg).not.toBeNull();
    expect(brandImg).toHaveAttribute("src", "/brand/Mourao_Logo_Transparente.png");
    expect(sidebar.querySelector(".clz-sidebar-brand-title")).toHaveTextContent("Mourão");
    expect(sidebar.querySelector(".clz-sidebar-brand-sub")).toHaveTextContent(
      "Clareza Contábil & Financeiro",
    );

    expect(screen.getByRole("tab", { name: "Workspace Financeiro" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("tab", { name: "Conciliação Bancária" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(screen.getByRole("tab", { name: "Contabilidade" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Administração IAM" })).not.toBeInTheDocument();

    unmount();

    mockAuthenticatedFetch(["financial.view", "users.manage"]);
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Administração IAM" })).toBeInTheDocument();
    });
  });

  it("recolhe e expande a sidebar no desktop pelo botão hambúrguer", async () => {
    mockAuthenticatedFetch(["financial.view"]);
    const { container } = render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Workspace Financeiro" })).toBeInTheDocument();
    });

    const shell = container.querySelector(".clz-shell");
    expect(shell?.className).not.toContain("is-sidebar-collapsed");

    const collapseBtn = screen.getByRole("button", { name: "Recolher menu" });
    expect(collapseBtn).toHaveAttribute("aria-controls", "clz-main-sidebar");
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(collapseBtn);

    expect(shell?.className).toContain("is-sidebar-collapsed");
    const expandBtn = screen.getByRole("button", { name: "Expandir menu" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(expandBtn);
    expect(shell?.className).not.toContain("is-sidebar-collapsed");
  });

  it("abre o drawer mobile pelo botão de menu e fecha com a tecla Escape", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(max-width: 960px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      mockAuthenticatedFetch(["financial.view"]);
      render(<App />);

      await waitFor(() => {
        expect(screen.getByRole("tab", { name: "Workspace Financeiro" })).toBeInTheDocument();
      });

      const sidebar = screen.getByLabelText("Navegação principal");
      expect(sidebar.className).not.toContain("is-open");

      const menuBtn = screen.getByRole("button", { name: "Abrir menu" });
      expect(menuBtn).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(menuBtn);

      expect(sidebar.className).toContain("is-open");
      expect(screen.getByRole("button", { name: "Fechar menu" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );

      fireEvent.keyDown(window, { key: "Escape" });

      expect(sidebar.className).not.toContain("is-open");
      expect(document.activeElement).toBe(menuBtn);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("renderiza LoginPage split executiva com bloqueio de duplo submit e erro RFC 9457", async () => {
    let resolveLogin!: (res: Response) => void;
    let loginCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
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
      if (url === "/api/v1/auth/login") {
        loginCalls += 1;
        return new Promise<Response>((resolve) => {
          resolveLogin = resolve;
        });
      }
      return jsonResponse({}, 404);
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Acessar plataforma" })).toBeInTheDocument();
    });

    expect(
      screen.getByText(/Governança financeira e contábil com precisão institucional/i),
    ).toBeInTheDocument();

    const loginBrandImg = document.querySelector(".clz-login-brand img.clz-brand-mark");
    expect(loginBrandImg).not.toBeNull();
    expect(loginBrandImg).toHaveAttribute("src", "/brand/Mourao_Logo_Transparente.png");
    expect(screen.getByRole("heading", { name: "Mourão" })).toBeInTheDocument();
    expect(screen.getByText("Clareza Contábil & Financeiro")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "operador@mourao.example" },
    });
    fireEvent.change(screen.getByLabelText("Senha"), {
      target: { value: "SenhaSegura123" },
    });

    const submitBtn = screen.getByRole("button", { name: "Entrar" });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(loginCalls).toBe(1);
    expect(screen.getByRole("button", { name: "Entrando..." })).toBeDisabled();

    resolveLogin(
      jsonResponse(
        {
          type: "https://clareza.example/problems/invalid-credentials",
          title: "Credenciais inválidas",
          status: 401,
          detail: "E-mail ou senha incorretos.",
          code: "INVALID_CREDENTIALS",
        },
        401,
      ),
    );

    await waitFor(() => {
      expect(screen.getByText("E-mail ou senha incorretos.")).toBeInTheDocument();
    });
  });
});
