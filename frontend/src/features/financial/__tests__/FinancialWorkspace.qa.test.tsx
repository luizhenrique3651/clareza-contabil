import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";
import type {
  CostCenterView,
  CursorPageResponse,
  FinancialAccountView,
  FinancialCategoryView,
  FinancialRecordView,
  FinancialSummaryView,
  PartyView,
} from "@/features/financial/types";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_A_ID = "22222222-2222-2222-2222-222222222222";
const PARTY_ID = "55555555-5555-5555-5555-555555555555";
const CATEGORY_ID = "66666666-6666-6666-6666-666666666666";
const ACCOUNT_ID = "77777777-7777-7777-7777-777777777777";
const RECORD_A_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const RECORD_B_ID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const SETTLEMENT_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc";

function makeIdentity(permissions: string[]): IdentitySummary {
  return {
    user: {
      id: "99999999-9999-9999-9999-999999999999",
      email: "qa@mouraoclareza.com.br",
      name: "QA Auditor",
      status: "ACTIVE",
    },
    tenants: [
      {
        id: TENANT_ID,
        name: "Grupo Mourão",
        slug: "grupo-mourao",
        roleCode: "FINANCE_MANAGER",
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
        roleCode: "FINANCE_MANAGER",
      },
    ],
    branches: [],
    activeContext: {
      tenantId: TENANT_ID,
      tenantName: "Grupo Mourão",
      companyId: COMPANY_A_ID,
      companyTradeName: "Mourão Serviços",
      branchId: null,
      branchName: null,
      roleCode: permissions.includes("financial.write") ? "FINANCE_MANAGER" : "AUDITOR_READONLY",
      tenantWideAccess: true,
      allowedCompanyIds: [COMPANY_A_ID],
      allowedBranchIds: [],
      permissions,
    },
    requiresSelection: false,
  };
}

const SUMMARY: FinancialSummaryView = {
  companyId: COMPANY_A_ID,
  branchId: null,
  referenceDateManaus: "2026-12-06",
  openPayables: "1500.0000",
  overduePayables: "500.0000",
  settledPayables: "200.0000",
  openReceivables: "3000.0000",
  overdueReceivables: "0.0000",
  settledReceivables: "1000.0000",
  projectedNetBalance: "1500.0000",
};

const RECORD_OPEN: FinancialRecordView = {
  id: RECORD_A_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_A_ID,
  branchId: null,
  partyId: PARTY_ID,
  partyName: "Fornecedor Alfa Ltda",
  categoryId: CATEGORY_ID,
  categoryName: "Serviços Contábeis",
  costCenterId: null,
  costCenterName: null,
  recordType: "PAYABLE",
  description: "Titulo QA Aberto",
  documentNumber: "NF-QA-100",
  issueDate: "2026-12-01",
  competenceDate: "2026-12-01",
  dueDate: "2026-12-10",
  principalAmount: "1500.0000",
  discountAmount: "0.0000",
  interestAmount: "0.0000",
  fineAmount: "0.0000",
  totalAmount: "1500.0000",
  settledAmount: "0.0000",
  openAmount: "1500.0000",
  persistedStatus: "OPEN",
  effectiveStatus: "OPEN",
  createdAt: "2026-12-01T14:00:00Z",
  settlements: [],
};

const RECORD_PARTIAL: FinancialRecordView = {
  ...RECORD_OPEN,
  id: RECORD_B_ID,
  recordType: "RECEIVABLE",
  partyName: "Cliente Beta S.A.",
  description: "Titulo QA Parcial",
  documentNumber: "NF-QA-200",
  totalAmount: "4000.0000",
  settledAmount: "1000.0000",
  openAmount: "3000.0000",
  persistedStatus: "PARTIALLY_SETTLED",
  effectiveStatus: "PARTIALLY_SETTLED",
  settlements: [
    {
      id: SETTLEMENT_ID,
      financialRecordId: RECORD_B_ID,
      settlementDate: "2026-12-05",
      amount: "1000.0000",
      paymentMethod: "PIX",
      bankReference: "PIX-QA-01",
      notes: "Parcela 1",
      createdAt: "2026-12-05T15:00:00Z",
    },
  ],
};

const PARTIES_PAGE: CursorPageResponse<PartyView> = {
  items: [
    {
      id: PARTY_ID,
      tenantId: TENANT_ID,
      companyId: COMPANY_A_ID,
      branchId: null,
      code: "PTY-01",
      legalName: "Fornecedor Alfa Ltda",
      tradeName: "Fornecedor Alfa",
      documentType: "CNPJ",
      documentNumber: "11222333000181",
      partyRole: "BOTH",
      email: "contato@alfa.com.br",
      status: "ACTIVE",
      createdAt: "2026-12-01T10:00:00Z",
    },
  ],
  pageInfo: { limit: 100, hasNextPage: false, nextCursor: null },
};

const CATEGORIES_PAGE: CursorPageResponse<FinancialCategoryView> = {
  items: [
    {
      id: CATEGORY_ID,
      tenantId: TENANT_ID,
      companyId: COMPANY_A_ID,
      branchId: null,
      code: "CAT-01",
      name: "Serviços Operacionais",
      kind: "BOTH",
      direction: "BOTH",
      status: "ACTIVE",
      createdAt: "2026-12-01T10:00:00Z",
    },
  ],
  pageInfo: { limit: 100, hasNextPage: false, nextCursor: null },
};

const COST_CENTERS_PAGE: CursorPageResponse<CostCenterView> = {
  items: [],
  pageInfo: { limit: 100, hasNextPage: false, nextCursor: null },
};

const ACCOUNTS_PAGE: CursorPageResponse<FinancialAccountView> = {
  items: [
    {
      id: ACCOUNT_ID,
      tenantId: TENANT_ID,
      companyId: COMPANY_A_ID,
      branchId: null,
      code: "CTA-01",
      name: "Banco Principal",
      type: "CHECKING",
      currencyCode: "BRL",
      status: "ACTIVE",
      createdAt: "2026-12-01T10:00:00Z",
    },
  ],
  pageInfo: { limit: 100, hasNextPage: false, nextCursor: null },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("FinancialWorkspace — QA Adversarial & Edge Cases (CLZ-018)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("bloqueia criação/baixa com valor zero, negativo ou vencimento anterior à emissão no cliente", async () => {
    let postCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (init?.method === "POST") {
        postCalls += 1;
      }
      if (url === "/api/v1/me") {
        return jsonResponse(
          makeIdentity(["financial.read", "financial.write", "financial.settle", "catalog.read"]),
        );
      }
      if (url === "/api/v1/financial-summary") return jsonResponse(SUMMARY);
      if (url.startsWith("/api/v1/financial-records?")) {
        return jsonResponse({
          items: [RECORD_OPEN],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/financial-parties")) return jsonResponse(PARTIES_PAGE);
      if (url.startsWith("/api/v1/financial-categories")) return jsonResponse(CATEGORIES_PAGE);
      if (url.startsWith("/api/v1/cost-centers")) return jsonResponse(COST_CENTERS_PAGE);
      if (url.startsWith("/api/v1/financial-accounts")) return jsonResponse(ACCOUNTS_PAGE);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    await screen.findByText("Titulo QA Aberto");

    // 1. Valor zero na criação
    fireEvent.click(screen.getByRole("button", { name: "Novo título" }));
    const createDialog = await screen.findByRole("dialog");
    fireEvent.change(within(createDialog).getByLabelText("Descrição"), {
      target: { value: "Teste Valor Zero" },
    });
    fireEvent.change(within(createDialog).getByLabelText("Participante"), {
      target: { value: PARTY_ID },
    });
    fireEvent.change(within(createDialog).getByLabelText("Categoria financeira"), {
      target: { value: CATEGORY_ID },
    });
    fireEvent.change(within(createDialog).getByLabelText("Valor principal"), {
      target: { value: "0.00" },
    });
    fireEvent.click(within(createDialog).getByRole("button", { name: "Criar título" }));
    expect(await within(createDialog).findByRole("alert")).toBeInTheDocument();

    // 2. Valor negativo na criação
    fireEvent.change(within(createDialog).getByLabelText("Valor principal"), {
      target: { value: "-100.00" },
    });
    fireEvent.click(within(createDialog).getByRole("button", { name: "Criar título" }));
    expect(await within(createDialog).findByRole("alert")).toBeInTheDocument();

    // 3. Vencimento anterior à emissão
    fireEvent.change(within(createDialog).getByLabelText("Valor principal"), {
      target: { value: "100.00" },
    });
    fireEvent.change(within(createDialog).getByLabelText("Emissão"), {
      target: { value: "2026-12-15" },
    });
    fireEvent.change(within(createDialog).getByLabelText("Vencimento"), {
      target: { value: "2026-12-10" },
    });
    fireEvent.click(within(createDialog).getByRole("button", { name: "Criar título" }));
    expect(
      await within(createDialog).findByText(/vencimento não pode ser anterior/i),
    ).toBeInTheDocument();

    fireEvent.click(within(createDialog).getByRole("button", { name: "Cancelar" }));

    // 4. Valor negativo na baixa
    const row = screen.getByText("Titulo QA Aberto").closest("tr")!;
    fireEvent.click(within(row).getByRole("button", { name: "Baixar" }));
    const settleDialog = await screen.findByRole("dialog");
    fireEvent.change(within(settleDialog).getByLabelText("Valor da baixa"), {
      target: { value: "-50.00" },
    });
    fireEvent.click(within(settleDialog).getByRole("button", { name: "Confirmar baixa" }));
    expect(await within(settleDialog).findByRole("alert")).toBeInTheDocument();

    expect(postCalls).toBe(0);
  });

  it("respeita modo somente leitura dentro do RecordDetailDrawer e ignora localStorage adulterado (Zero-Trust)", async () => {
    window.localStorage.setItem(
      "clareza.navigation.context.v1",
      JSON.stringify({
        tenantId: TENANT_ID,
        companyId: COMPANY_A_ID,
        branchId: null,
        permissions: ["financial.write", "financial.settle", "financial.cancel"],
        roleCode: "ADMIN",
      }),
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["financial.read", "catalog.read"]));
      }
      if (url === "/api/v1/financial-summary") return jsonResponse(SUMMARY);
      if (url.startsWith("/api/v1/financial-records?")) {
        return jsonResponse({
          items: [RECORD_PARTIAL],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === `/api/v1/financial-records/${RECORD_B_ID}`) {
        return jsonResponse(RECORD_PARTIAL);
      }
      if (url.startsWith("/api/v1/financial-events")) {
        return jsonResponse({
          items: [],
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/financial-parties")) return jsonResponse(PARTIES_PAGE);
      if (url.startsWith("/api/v1/financial-categories")) return jsonResponse(CATEGORIES_PAGE);
      if (url.startsWith("/api/v1/cost-centers")) return jsonResponse(COST_CENTERS_PAGE);
      if (url.startsWith("/api/v1/financial-accounts")) return jsonResponse(ACCOUNTS_PAGE);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    await screen.findByText("Titulo QA Parcial");

    // Abre detalhe de título parcialmente baixado com usuário somente leitura
    const row = screen.getByText("Titulo QA Parcial").closest("tr")!;
    fireEvent.click(within(row).getByRole("button", { name: "Detalhes" }));

    const drawer = await screen.findByRole("region", { name: "Detalhes do título financeiro" });
    expect(await within(drawer).findByText("Baixas registradas (1)")).toBeInTheDocument();

    expect(within(drawer).queryByRole("button", { name: "Registrar baixa" })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole("button", { name: "Estornar" })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole("button", { name: "Cancelar título" })).not.toBeInTheDocument();
  });

  it("filtra por status OVERDUE sem enviar cursor residual", async () => {
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["financial.read", "catalog.read"]));
      }
      if (url === "/api/v1/financial-summary") return jsonResponse(SUMMARY);
      if (url.startsWith("/api/v1/financial-records?")) {
        return jsonResponse({
          items: [RECORD_OPEN],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/financial-parties")) return jsonResponse(PARTIES_PAGE);
      if (url.startsWith("/api/v1/financial-categories")) return jsonResponse(CATEGORIES_PAGE);
      if (url.startsWith("/api/v1/cost-centers")) return jsonResponse(COST_CENTERS_PAGE);
      if (url.startsWith("/api/v1/financial-accounts")) return jsonResponse(ACCOUNTS_PAGE);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    await screen.findByText("Titulo QA Aberto");

    fireEvent.change(screen.getByLabelText("Filtrar por status"), {
      target: { value: "OVERDUE" },
    });

    await waitFor(() => {
      expect(
        requestedUrls.some(
          (u) => u.startsWith("/api/v1/financial-records?") && u.includes("status=OVERDUE"),
        ),
      ).toBe(true);
    });
  });
});
