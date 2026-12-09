import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";
import type {
  AccountingAccountView,
  AccountingPostingSettingsView,
  DreReportView,
  GeneralLedgerReportView,
  JournalEntryDetailView,
  TrialBalanceReportView,
} from "@/features/accounting/types";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_A_ID = "22222222-2222-2222-2222-222222222222";
const COMPANY_B_ID = "33333333-3333-3333-3333-333333333333";
const BRANCH_ID = "44444444-4444-4444-4444-444444444444";
const ACCT_PAY_ID = "a1111111-1111-1111-1111-111111111111";
const ACCT_REC_ID = "a2222222-2222-2222-2222-222222222222";
const ENTRY_1_ID = "e1111111-1111-1111-1111-111111111111";

function makeIdentity(
  permissions: string[],
  overrides?: Partial<IdentitySummary["activeContext"]>,
): IdentitySummary {
  const companyId = overrides?.companyId ?? COMPANY_A_ID;
  return {
    user: {
      id: "99999999-9999-9999-9999-999999999999",
      email: "contador@mouraoclareza.com.br",
      name: "Marina Mourão",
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
        id: COMPANY_A_ID,
        tenantId: TENANT_ID,
        legalName: "Mourão Serviços Ltda",
        tradeName: "Mourão Serviços",
        taxId: "12345678000190",
        roleCode: "ACCOUNTANT",
      },
      {
        id: COMPANY_B_ID,
        tenantId: TENANT_ID,
        legalName: "Mourão Comércio Ltda",
        tradeName: "Mourão Comércio",
        taxId: "98765432000110",
        roleCode: "ACCOUNTANT",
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
      roleCode: "ACCOUNTANT",
      tenantWideAccess: true,
      allowedCompanyIds: [COMPANY_A_ID, COMPANY_B_ID],
      allowedBranchIds: [BRANCH_ID],
      permissions,
      ...overrides,
    },
    requiresSelection: false,
  };
}

const ACCT_PAY: AccountingAccountView = {
  id: ACCT_PAY_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_A_ID,
  parentId: null,
  code: "2.1.01.001",
  name: "Fornecedores a Pagar",
  accountType: "LIABILITY",
  normalSide: "CREDIT",
  dreGroup: null,
  isPosting: true,
  isActive: true,
  createdAt: "2026-12-01T10:00:00Z",
};

const ACCT_REC: AccountingAccountView = {
  id: ACCT_REC_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_A_ID,
  parentId: null,
  code: "1.1.02.001",
  name: "Clientes a Receber",
  accountType: "ASSET",
  normalSide: "DEBIT",
  dreGroup: null,
  isPosting: true,
  isActive: true,
  createdAt: "2026-12-01T10:00:00Z",
};

const POSTING_SETTINGS: AccountingPostingSettingsView = {
  companyId: COMPANY_A_ID,
  autoPostingEnabled: false,
  regime: "CASH",
  payablesControlAccountId: null,
  receivablesControlAccountId: null,
  interestExpenseAccountId: null,
  interestRevenueAccountId: null,
  discountReceivedAccountId: null,
  discountGrantedAccountId: null,
  updatedAt: null,
};

const TRIAL_BALANCE: TrialBalanceReportView = {
  companyId: COMPANY_A_ID,
  branchId: null,
  fromDate: "2026-12-01",
  toDate: "2026-12-06",
  generatedAt: "2026-12-06T12:00:00Z",
  dataSource: "ACCOUNTING_POSTED",
  isBalanced: true,
  totalOpeningDebit: "0.0000",
  totalOpeningCredit: "0.0000",
  totalPeriodDebit: "1500.0000",
  totalPeriodCredit: "1500.0000",
  totalClosingDebit: "1500.0000",
  totalClosingCredit: "1500.0000",
  rows: [
    {
      accountId: ACCT_REC_ID,
      accountCode: "1.1.02.001",
      accountName: "Clientes a Receber",
      accountType: "ASSET",
      normalSide: "DEBIT",
      isPosting: true,
      parentId: null,
      openingBalance: "0.0000",
      openingSide: "ZERO",
      periodDebit: "1500.0000",
      periodCredit: "0.0000",
      closingBalance: "1500.0000",
      closingSide: "DEBIT",
    },
  ],
};

const LEDGER_PAGE_1: GeneralLedgerReportView = {
  companyId: COMPANY_A_ID,
  branchId: null,
  account: ACCT_PAY,
  fromDate: "2026-12-01",
  toDate: "2026-12-06",
  generatedAt: "2026-12-06T12:00:00Z",
  dataSource: "ACCOUNTING_POSTED",
  openingBalance: "0.0000",
  openingSide: "ZERO",
  totalDebit: "0.0000",
  totalCredit: "1500.0000",
  closingBalance: "1500.0000",
  closingSide: "CREDIT",
  items: [
    {
      lineId: "l1",
      journalEntryId: ENTRY_1_ID,
      entryNumber: "JE-202612-000001",
      entryDate: "2026-12-05",
      entryStatus: "POSTED",
      sourceType: "PAYABLE",
      sourceId: null,
      reversesEntryId: null,
      lineNumber: 1,
      description: "Provisão fornecedor",
      costCenterCode: null,
      debit: "0.0000",
      credit: "1500.0000",
      runningBalance: "1500.0000",
      runningSide: "CREDIT",
    },
  ],
  pageInfo: { limit: 50, hasNextPage: true, nextCursor: "gl-cursor-2" },
};

const LEDGER_PAGE_2: GeneralLedgerReportView = {
  ...LEDGER_PAGE_1,
  items: [
    {
      ...LEDGER_PAGE_1.items[0],
      lineId: "l2",
      entryNumber: "JE-202612-000002",
      description: "Segunda página do Razão",
      runningBalance: "2000.0000",
    },
  ],
  pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
};

const DRE_REPORT: DreReportView = {
  companyId: COMPANY_A_ID,
  branchId: null,
  fromDate: "2026-12-01",
  toDate: "2026-12-06",
  generatedAt: "2026-12-06T12:00:00Z",
  dataSource: "EMPTY_NO_POSTINGS",
  grossRevenue: "0.0000",
  revenueDeductions: "0.0000",
  netRevenue: "0.0000",
  cogs: "0.0000",
  grossProfit: "0.0000",
  operatingExpenses: "500.0000",
  operatingIncome: "-500.0000",
  financialRevenue: "0.0000",
  financialExpense: "0.0000",
  financialResult: "0.0000",
  ebt: "-500.0000",
  incomeTax: "0.0000",
  netIncome: "-500.0000",
  netMarginPercent: null,
  sections: [
    {
      code: "OPERATING_EXPENSES",
      label: "Despesas Operacionais",
      kind: "GROUP",
      sign: "-",
      amount: "500.0000",
      accounts: [],
      journalEntryIds: [ENTRY_1_ID],
    },
  ],
};

const ENTRY_1_DETAIL: JournalEntryDetailView = {
  id: ENTRY_1_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_A_ID,
  branchId: null,
  entryNumber: "JE-202612-000001",
  entryDate: "2026-12-05",
  description: "Lançamento Drilldown DRE",
  sourceType: "PAYABLE",
  sourceId: null,
  status: "POSTED",
  postedAt: "2026-12-05T14:00:00Z",
  reversesEntryId: null,
  totalDebit: "500.0000",
  totalCredit: "500.0000",
  lineCount: 2,
  createdById: "99999999-9999-9999-9999-999999999999",
  createdAt: "2026-12-05T14:00:00Z",
  lines: [],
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

describe("AccountingReportsAndSettings (CLZ-021 + CLZ-022)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("configura Regras de Contabilização com Idempotency-Key e valida contas obrigatórias em ACCRUAL", async () => {
    let putHeaders: Record<string, string> = {};
    let putBody: Record<string, unknown> = {};

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url === "/api/v1/me") return jsonResponse(makeIdentity(["accounting.manage"]));
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;

      if (url.startsWith("/api/v1/accounting/accounts")) {
        return jsonResponse({
          items: [ACCT_PAY, ACCT_REC],
          pageInfo: { limit: 100, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/accounting/entries")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/accounting/periods")) {
        return jsonResponse({ items: [] });
      }
      if (url === "/api/v1/accounting/posting-settings" && (!init?.method || init.method === "GET")) {
        return jsonResponse(POSTING_SETTINGS);
      }
      if (url === "/api/v1/accounting/posting-settings" && init?.method === "PUT") {
        putHeaders = headers;
        putBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse({ ...POSTING_SETTINGS, ...putBody, updatedAt: "2026-12-06T20:00:00Z" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Contabilidade" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Regras de Contabilização" }));

    expect(await screen.findByLabelText("Habilitar contabilização automática")).toBeInTheDocument();

    // Habilita autoPostingEnabled em ACCRUAL sem contas -> valida no cliente
    fireEvent.click(screen.getByLabelText("Habilitar contabilização automática"));
    fireEvent.change(screen.getByLabelText("Regime contábil"), { target: { value: "ACCRUAL" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar regras de contabilização" }));
    expect(await screen.findByText(/informe as contas de controle/)).toBeInTheDocument();

    // Seleciona contas de controle e salva
    fireEvent.change(screen.getByLabelText("Conta de Controle — Contas a Pagar"), {
      target: { value: ACCT_PAY_ID },
    });
    fireEvent.change(screen.getByLabelText("Conta de Controle — Contas a Receber"), {
      target: { value: ACCT_REC_ID },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar regras de contabilização" }));

    expect(
      await screen.findByText("Regras de contabilização automática salvas com sucesso."),
    ).toBeInTheDocument();
    expect(putHeaders["Idempotency-Key"]).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(putBody.autoPostingEnabled).toBe(true);
    expect(putBody.regime).toBe("ACCRUAL");
  });

  it("exibe Balancete equilibrado, Razão paginado via keyset e DRE com netMarginPercent=null + drill-down no Drawer", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url === "/api/v1/me") return jsonResponse(makeIdentity(["accounting.view"]));
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;

      if (url.startsWith("/api/v1/accounting/accounts")) {
        return jsonResponse({
          items: [ACCT_PAY, ACCT_REC],
          pageInfo: { limit: 100, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/accounting/entries/")) {
        return jsonResponse(ENTRY_1_DETAIL);
      }
      if (url.startsWith("/api/v1/accounting/entries")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/accounting/periods")) {
        return jsonResponse({ items: [] });
      }
      if (url.startsWith("/api/v1/accounting/reports/trial-balance")) {
        return jsonResponse(TRIAL_BALANCE);
      }
      if (url.startsWith("/api/v1/accounting/reports/general-ledger")) {
        return jsonResponse(url.includes("cursor=gl-cursor-2") ? LEDGER_PAGE_2 : LEDGER_PAGE_1);
      }
      if (url.startsWith("/api/v1/accounting/reports/dre")) {
        return jsonResponse(DRE_REPORT);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Contabilidade" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Relatórios" }));

    // 1. Balancete
    expect(await screen.findByText("Equilibrado")).toBeInTheDocument();
    expect(screen.getByText(/Clientes a Receber/)).toBeInTheDocument();

    // 2. Razão Analítico com paginação keyset
    fireEvent.click(screen.getByRole("tab", { name: "Razão Analítico" }));
    expect(await screen.findByText("Provisão fornecedor")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Próxima página" }));
    expect(await screen.findByText("Segunda página do Razão")).toBeInTheDocument();

    // 3. DRE com netMarginPercent=null ("—") e drill-down abrindo JournalEntryDetailDrawer
    fireEvent.click(screen.getByRole("tab", { name: "DRE (Demonstração do Resultado)" }));
    expect(await screen.findByText("Sem lançamentos efetivados no período")).toBeInTheDocument();
    expect(screen.getByText("Despesas Operacionais")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Ver lançamento 1" }));
    const drawer = await screen.findByRole("region", { name: "Detalhes do lançamento contábil" });
    expect(await within(drawer).findByText(/Lançamento Drilldown DRE/)).toBeInTheDocument();
  });

  it("bloqueia alteração de Regras de Contabilização em escopo BRANCH e reseta ao trocar empresa", async () => {
    let activeCompany = COMPANY_A_ID;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url === "/api/v1/me") {
        activeCompany = headers["X-Clareza-Company-Id"] || activeCompany;
        return jsonResponse(
          makeIdentity(["accounting.manage"], {
            companyId: activeCompany,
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
        return jsonResponse({ items: [ACCT_PAY], pageInfo: { limit: 100, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/accounting/entries")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/accounting/periods")) {
        return jsonResponse({ items: [] });
      }
      if (url === "/api/v1/accounting/posting-settings") {
        return jsonResponse(POSTING_SETTINGS);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Contabilidade" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Regras de Contabilização" }));

    expect(await screen.findByText(/em escopo de empresa\/tenant/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Salvar regras de contabilização" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Empresa ativa"), { target: { value: COMPANY_B_ID } });
    await waitFor(() => {
      expect(screen.getByText(/Contexto: Mourão Comércio/)).toBeInTheDocument();
    });
  });
});
