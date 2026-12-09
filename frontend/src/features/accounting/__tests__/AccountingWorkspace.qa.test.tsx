import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";
import type {
  AccountingAccountView,
  AccountingPeriodView,
  JournalEntryDetailView,
  JournalEntrySummaryView,
} from "@/features/accounting/types";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_ID = "22222222-2222-2222-2222-222222222222";
const BRANCH_ID = "44444444-4444-4444-4444-444444444444";
const ACCT_CAIXA_ID = "a1111111-1111-1111-1111-111111111111";
const ACCT_CAPITAL_ID = "a2222222-2222-2222-2222-222222222222";
const ENTRY_DRAFT_ID = "e1111111-1111-1111-1111-111111111111";

function makeIdentity(
  permissions: string[],
  overrides?: Partial<IdentitySummary["activeContext"]>,
): IdentitySummary {
  return {
    user: {
      id: "99999999-9999-9999-9999-999999999999",
      email: "qa-contabil@mouraoclareza.com.br",
      name: "QA Contábil",
      status: "ACTIVE",
    },
    tenants: [
      {
        id: TENANT_ID,
        name: "Grupo Mourão",
        slug: "grupo-mourao",
        roleCode: "ACCOUNTANT",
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
        roleCode: "ACCOUNTANT",
      },
    ],
    branches: [
      {
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        companyId: COMPANY_ID,
        name: "Matriz Manaus",
        code: "MAO-01",
        taxId: "12345678000190",
      },
    ],
    activeContext: {
      tenantId: TENANT_ID,
      tenantName: "Grupo Mourão",
      companyId: COMPANY_ID,
      companyTradeName: "Mourão Serviços",
      branchId: null,
      branchName: null,
      roleCode: "ACCOUNTANT",
      tenantWideAccess: true,
      allowedCompanyIds: [COMPANY_ID],
      allowedBranchIds: [BRANCH_ID],
      permissions,
      ...overrides,
    },
    requiresSelection: false,
  };
}

const ACCOUNT_CAIXA: AccountingAccountView = {
  id: ACCT_CAIXA_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  parentId: null,
  code: "1.1.01.001",
  name: "Caixa Geral",
  accountType: "ASSET",
  normalSide: "DEBIT",
  dreGroup: null,
  isPosting: true,
  isActive: true,
  createdAt: "2026-12-01T10:00:00Z",
};

const ACCOUNT_CAPITAL: AccountingAccountView = {
  id: ACCT_CAPITAL_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  parentId: null,
  code: "3.1.01.001",
  name: "Capital Social",
  accountType: "EQUITY",
  normalSide: "CREDIT",
  dreGroup: null,
  isPosting: true,
  isActive: true,
  createdAt: "2026-12-01T10:00:00Z",
};

const ENTRY_DRAFT: JournalEntrySummaryView = {
  id: ENTRY_DRAFT_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  branchId: BRANCH_ID,
  entryNumber: "JE-202612-000010",
  entryDate: "2026-12-06",
  description: "Rascunho QA",
  sourceType: "MANUAL",
  sourceId: null,
  status: "DRAFT",
  postedAt: null,
  reversesEntryId: null,
  totalDebit: "500.0000",
  totalCredit: "500.0000",
  lineCount: 2,
  createdById: "99999999-9999-9999-9999-999999999999",
  createdAt: "2026-12-06T10:00:00Z",
};

const ENTRY_DRAFT_DETAIL: JournalEntryDetailView = {
  ...ENTRY_DRAFT,
  lines: [
    {
      id: "l1",
      lineNumber: 1,
      accountId: ACCT_CAIXA_ID,
      accountCode: "1.1.01.001",
      accountName: "Caixa Geral",
      costCenterId: null,
      costCenterCode: null,
      description: "Débito QA",
      debit: "500.0000",
      credit: "0.0000",
    },
    {
      id: "l2",
      lineNumber: 2,
      accountId: ACCT_CAPITAL_ID,
      accountCode: "3.1.01.001",
      accountName: "Capital Social",
      costCenterId: null,
      costCenterCode: null,
      description: "Crédito QA",
      debit: "0.0000",
      credit: "500.0000",
    },
  ],
};

const PERIOD_CLOSED: AccountingPeriodView = {
  id: "p1",
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  year: 2026,
  month: 11,
  status: "CLOSED",
  closedAt: "2026-12-01T18:00:00Z",
  closedById: "99999999-9999-9999-9999-999999999999",
  reopenedAt: null,
  reopenedById: null,
  reopenReason: null,
  updatedAt: "2026-12-01T18:00:00Z",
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
      companyId: COMPANY_ID,
      branchId: null,
      referenceDateManaus: "2026-12-06",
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

describe("AccountingWorkspace — QA Adversarial & Edge Cases (CLZ-020 UI)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("escopo BRANCH com accounting.manage permite lançar/postar mas bloqueia criação de conta e fechamento/reabertura de período", async () => {
    let entryState: JournalEntryDetailView = { ...ENTRY_DRAFT_DETAIL };
    let postKey: string | undefined;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url === "/api/v1/me") {
        return jsonResponse(
          makeIdentity(["accounting.manage"], {
            tenantWideAccess: false,
            allowedCompanyIds: [],
            branchId: BRANCH_ID,
            branchName: "Matriz Manaus",
          }),
        );
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;

      if (url.startsWith("/api/v1/accounting/accounts")) {
        return jsonResponse({
          items: [ACCOUNT_CAIXA, ACCOUNT_CAPITAL],
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/accounting/entries?")) {
        return jsonResponse({
          items: [{ ...ENTRY_DRAFT, status: entryState.status }],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === `/api/v1/accounting/entries/${ENTRY_DRAFT_ID}` && (!init?.method || init.method === "GET")) {
        return jsonResponse(entryState);
      }
      if (url === `/api/v1/accounting/entries/${ENTRY_DRAFT_ID}/post` && init?.method === "POST") {
        postKey = headers["Idempotency-Key"];
        entryState = { ...entryState, status: "POSTED", postedAt: "2026-12-06T12:00:00Z" };
        return jsonResponse(entryState, 200);
      }
      if (url.startsWith("/api/v1/accounting/periods")) {
        return jsonResponse({ items: [PERIOD_CLOSED] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Contabilidade" }));

    // Plano de Contas: botão Nova conta contábil bloqueado em escopo BRANCH
    expect(await screen.findByText("1.1.01.001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nova conta contábil" })).not.toBeInTheDocument();

    // Lançamentos: Novo lançamento permitido + Postar rascunho no drawer
    fireEvent.click(screen.getByRole("tab", { name: "Lançamentos (Diário)" }));
    expect(await screen.findByRole("button", { name: "Novo lançamento" })).toBeInTheDocument();
    expect(await screen.findByText("Rascunho QA")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Detalhes" }));
    const drawer = await screen.findByRole("region", { name: "Detalhes do lançamento contábil" });
    fireEvent.click(await within(drawer).findByRole("button", { name: "Postar lançamento" }));
    expect(await screen.findByText("Lançamento contábil postado com sucesso.")).toBeInTheDocument();
    expect(postKey).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);

    // Períodos Contábeis: Fechar competência e Reabrir bloqueados em escopo BRANCH
    fireEvent.click(screen.getByRole("tab", { name: "Períodos Contábeis" }));
    expect(await screen.findByText("11/2026")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fechar competência" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reabrir" })).not.toBeInTheDocument();
  });

  it("rejeita dreGroup em conta ASSET e linha com débito+crédito simultâneos no cliente, e ignora localStorage adulterado", async () => {
    let postCalls = 0;

    window.localStorage.setItem(
      "clareza.navigation.context.v1",
      JSON.stringify({
        tenantId: TENANT_ID,
        companyId: COMPANY_ID,
        branchId: null,
        permissions: ["accounting.manage"],
      }),
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (init?.method === "POST") {
        postCalls += 1;
      }
      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["accounting.manage"]));
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;
      if (url.startsWith("/api/v1/accounting/accounts")) {
        return jsonResponse({
          items: [ACCOUNT_CAIXA, ACCOUNT_CAPITAL],
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/accounting/entries")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/accounting/periods")) {
        return jsonResponse({ items: [] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Contabilidade" }));

    // 1. Conta ASSET não exibe Grupo DRE e código inválido (minúsculo) é rejeitado no cliente
    fireEvent.click(await screen.findByRole("button", { name: "Nova conta contábil" }));
    const accDialog = await screen.findByRole("dialog");
    expect(within(accDialog).queryByLabelText(/Grupo DRE/i)).not.toBeInTheDocument();
    fireEvent.change(within(accDialog).getByLabelText("Código contábil"), { target: { value: "!@#" } });
    fireEvent.change(within(accDialog).getByLabelText("Nome da conta"), { target: { value: "Conta Inválida" } });
    fireEvent.click(within(accDialog).getByRole("button", { name: "Cadastrar conta" }));
    expect(await within(accDialog).findByRole("alert")).toBeInTheDocument();
    fireEvent.click(within(accDialog).getByRole("button", { name: "Cancelar" }));

    // 2. Linha com débito e crédito simultâneos (mesmo somando igual) -> bloqueado pelo schema Zod
    fireEvent.click(screen.getByRole("tab", { name: "Lançamentos (Diário)" }));
    fireEvent.click(await screen.findByRole("button", { name: "Novo lançamento" }));
    const jeDialog = await screen.findByRole("dialog");
    fireEvent.change(within(jeDialog).getByLabelText("Descrição do lançamento"), {
      target: { value: "Lançamento Inválido" },
    });
    fireEvent.change(within(jeDialog).getByLabelText("Conta da linha 1"), { target: { value: ACCT_CAIXA_ID } });
    fireEvent.change(within(jeDialog).getByLabelText("Débito da linha 1"), { target: { value: "100.00" } });
    fireEvent.change(within(jeDialog).getByLabelText("Crédito da linha 1"), { target: { value: "100.00" } });
    fireEvent.change(within(jeDialog).getByLabelText("Conta da linha 2"), { target: { value: ACCT_CAPITAL_ID } });
    fireEvent.change(within(jeDialog).getByLabelText("Débito da linha 2"), { target: { value: "100.00" } });
    fireEvent.change(within(jeDialog).getByLabelText("Crédito da linha 2"), { target: { value: "100.00" } });

    fireEvent.click(within(jeDialog).getByRole("button", { name: "Salvar lançamento" }));
    expect(await within(jeDialog).findByRole("alert")).toBeInTheDocument();

    expect(postCalls).toBe(0);

    // Zero-Trust: localStorage nunca persiste permissions
    const stored = window.localStorage.getItem("clareza.navigation.context.v1");
    expect(stored).not.toBeNull();
    expect(stored).not.toContain("permissions");
  });
});
