import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";
import type {
  CostCenterView,
  CursorPageResponse,
  FinancialAccountView,
  FinancialCategoryView,
  FinancialEventView,
  FinancialRecordView,
  FinancialSummaryView,
  PartyView,
} from "@/features/financial/types";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_A_ID = "22222222-2222-2222-2222-222222222222";
const COMPANY_B_ID = "33333333-3333-3333-3333-333333333333";
const BRANCH_1_ID = "44444444-4444-4444-4444-444444444444";
const PARTY_ID = "55555555-5555-5555-5555-555555555555";
const CATEGORY_ID = "66666666-6666-6666-6666-666666666666";
const ACCOUNT_ID = "77777777-7777-7777-7777-777777777777";
const RECORD_A_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const RECORD_B_ID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const SETTLEMENT_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc";

function makeIdentity(permissions: string[], companyId = COMPANY_A_ID): IdentitySummary {
  return {
    user: {
      id: "99999999-9999-9999-9999-999999999999",
      email: "contabil@mouraoclareza.com.br",
      name: "Marina Mourão",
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
      {
        id: COMPANY_B_ID,
        tenantId: TENANT_ID,
        legalName: "Mourão Comércio Ltda",
        tradeName: "Mourão Comércio",
        taxId: "98765432000110",
        roleCode: "FINANCE_MANAGER",
      },
    ],
    branches: [
      {
        id: BRANCH_1_ID,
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
      roleCode: permissions.includes("financial.write") ? "FINANCE_MANAGER" : "AUDITOR_READONLY",
      tenantWideAccess: true,
      allowedCompanyIds: [COMPANY_A_ID, COMPANY_B_ID],
      allowedBranchIds: [BRANCH_1_ID],
      permissions,
    },
    requiresSelection: false,
  };
}

const SUMMARY_A: FinancialSummaryView = {
  companyId: COMPANY_A_ID,
  branchId: null,
  referenceDateManaus: "2026-12-06",
  openPayables: "1500.0000",
  overduePayables: "500.0000",
  settledPayables: "200.0000",
  openReceivables: "4000.0000",
  overdueReceivables: "0.0000",
  settledReceivables: "1000.0000",
  projectedNetBalance: "2500.0000",
};

const RECORD_A: FinancialRecordView = {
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
  description: "Titulo Alfa Energia",
  documentNumber: "NF-100",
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

const RECORD_B: FinancialRecordView = {
  ...RECORD_A,
  id: RECORD_B_ID,
  recordType: "RECEIVABLE",
  partyName: "Cliente Beta S.A.",
  description: "Titulo Beta Consultoria",
  documentNumber: "NF-200",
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
      bankReference: "PIX-9988",
      notes: "Entrada parcial",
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

describe("FinancialWorkspace (CLZ-018)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("lista títulos, aplica filtros, pagina via keyset cursor e reseta cursor ao trocar filtro/contexto", async () => {
    const requestedUrls: string[] = [];

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requestedUrls.push(url);

      if (url === "/api/v1/me") {
        const companyId = headers["X-Clareza-Company-Id"] || COMPANY_A_ID;
        return jsonResponse(
          makeIdentity(
            ["financial.read", "financial.write", "financial.settle", "financial.cancel", "catalog.read"],
            companyId,
          ),
        );
      }
      if (url === "/api/v1/financial-summary") {
        return jsonResponse(SUMMARY_A);
      }
      if (url.startsWith("/api/v1/financial-records?")) {
        if (url.includes("cursor=cursor-page-2")) {
          return jsonResponse({
            items: [RECORD_B],
            pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
          });
        }
        return jsonResponse({
          items: [RECORD_A],
          pageInfo: { limit: 25, hasNextPage: true, nextCursor: "cursor-page-2" },
        });
      }
      if (url.startsWith("/api/v1/financial-parties")) return jsonResponse(PARTIES_PAGE);
      if (url.startsWith("/api/v1/financial-categories")) return jsonResponse(CATEGORIES_PAGE);
      if (url.startsWith("/api/v1/cost-centers")) return jsonResponse(COST_CENTERS_PAGE);
      if (url.startsWith("/api/v1/financial-accounts")) return jsonResponse(ACCOUNTS_PAGE);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);

    expect(await screen.findByText("Titulo Alfa Energia")).toBeInTheDocument();
    expect(screen.getAllByText("R$ 1.500,00").length).toBeGreaterThanOrEqual(1);

    // Avança para página 2 via cursor keyset
    fireEvent.click(screen.getByRole("button", { name: "Próxima página" }));
    expect(await screen.findByText("Titulo Beta Consultoria")).toBeInTheDocument();

    // Troca filtro de tipo -> deve resetar cursor (sem cursor=cursor-page-2)
    fireEvent.change(screen.getByLabelText("Filtrar por tipo"), { target: { value: "PAYABLE" } });
    expect(await screen.findByText("Titulo Alfa Energia")).toBeInTheDocument();
    const lastFilteredCall = [...requestedUrls]
      .reverse()
      .find((u) => u.startsWith("/api/v1/financial-records?") && u.includes("type=PAYABLE"));
    expect(lastFilteredCall).toBeDefined();
    expect(lastFilteredCall).not.toContain("cursor=");

    // Troca de empresa deve isolar cache e buscar novamente
    fireEvent.change(screen.getByLabelText("Empresa ativa"), { target: { value: COMPANY_B_ID } });
    await waitFor(() => {
      const meCalls = fetchMock.mock.calls.filter(([u]) => u === "/api/v1/me");
      expect(meCalls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("cria título com Idempotency-Key válida e exibe erro RFC 9457 por campo", async () => {
    let postHeaders: Record<string, string> = {};
    let attempt = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return jsonResponse(
          makeIdentity(["financial.read", "financial.write", "catalog.read"]),
        );
      }
      if (url === "/api/v1/financial-summary") return jsonResponse(SUMMARY_A);
      if (url.startsWith("/api/v1/financial-records?")) {
        return jsonResponse({
          items: [RECORD_A],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === "/api/v1/financial-records" && init?.method === "POST") {
        attempt += 1;
        postHeaders = (init.headers ?? {}) as Record<string, string>;
        if (attempt === 1) {
          return jsonResponse(
            {
              type: "https://clareza.example/problems/validation",
              title: "Erro de validação",
              status: 422,
              detail: "Dados inválidos para criação do título.",
              code: "VALIDATION_ERROR",
              errors: [
                {
                  field: "principalAmount",
                  code: "AMOUNT_NOT_POSITIVE",
                  message: "Informe um valor maior que zero.",
                },
              ],
            },
            422,
          );
        }
        return jsonResponse(RECORD_A, 201);
      }
      if (url.startsWith("/api/v1/financial-parties")) return jsonResponse(PARTIES_PAGE);
      if (url.startsWith("/api/v1/financial-categories")) return jsonResponse(CATEGORIES_PAGE);
      if (url.startsWith("/api/v1/cost-centers")) return jsonResponse(COST_CENTERS_PAGE);
      if (url.startsWith("/api/v1/financial-accounts")) return jsonResponse(ACCOUNTS_PAGE);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    await screen.findByText("Titulo Alfa Energia");

    fireEvent.click(screen.getByRole("button", { name: "Novo título" }));
    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText("Descrição"), {
      target: { value: "Honorários contábeis" },
    });
    fireEvent.change(within(dialog).getByLabelText("Participante"), {
      target: { value: PARTY_ID },
    });
    fireEvent.change(within(dialog).getByLabelText("Categoria financeira"), {
      target: { value: CATEGORY_ID },
    });
    fireEvent.change(within(dialog).getByLabelText("Valor principal"), {
      target: { value: "1500,00" },
    });

    // 1ª tentativa retorna 422 RFC 9457
    fireEvent.click(within(dialog).getByRole("button", { name: "Criar título" }));
    expect(await within(dialog).findByText("principalAmount:")).toBeInTheDocument();
    expect(postHeaders["Idempotency-Key"]).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);

    // 2ª tentativa cria com sucesso
    fireEvent.click(within(dialog).getByRole("button", { name: "Criar título" }));
    expect(await screen.findByText("Título financeiro criado com sucesso.")).toBeInTheDocument();
  });

  it("registra baixa parcial/integral, estorna baixa e cancela título com Idempotency-Key", async () => {
    const mutationCalls: Array<{ url: string; key: string | undefined; body: unknown }> = [];
    let currentRecordA = { ...RECORD_A };
    let currentRecordB = { ...RECORD_B };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url === "/api/v1/me") {
        return jsonResponse(
          makeIdentity([
            "financial.read",
            "financial.write",
            "financial.settle",
            "financial.cancel",
            "catalog.read",
          ]),
        );
      }
      if (url === "/api/v1/financial-summary") return jsonResponse(SUMMARY_A);
      if (url.startsWith("/api/v1/financial-records?")) {
        return jsonResponse({
          items: [currentRecordA, currentRecordB],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === `/api/v1/financial-records/${RECORD_A_ID}` && (!init?.method || init.method === "GET")) {
        return jsonResponse(currentRecordA);
      }
      if (url === `/api/v1/financial-records/${RECORD_B_ID}` && (!init?.method || init.method === "GET")) {
        return jsonResponse(currentRecordB);
      }
      if (url.startsWith("/api/v1/financial-events")) {
        const events: FinancialEventView[] = [
          {
            id: "e1",
            tenantId: TENANT_ID,
            companyId: COMPANY_A_ID,
            branchId: null,
            financialRecordId: RECORD_B_ID,
            eventType: "RECEIPT",
            amount: "1000.0000",
            payload: { receiptId: SETTLEMENT_ID, note: "Entrada parcial" },
            actorUserId: null,
            occurredAt: "2026-12-05T15:00:00Z",
          },
        ];
        return jsonResponse({
          items: events,
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === `/api/v1/financial-records/${RECORD_A_ID}/settlements` && init?.method === "POST") {
        mutationCalls.push({
          url,
          key: headers["Idempotency-Key"],
          body: JSON.parse(String(init.body)),
        });
        currentRecordA = {
          ...currentRecordA,
          settledAmount: "500.0000",
          openAmount: "1000.0000",
          persistedStatus: "PARTIALLY_SETTLED",
          effectiveStatus: "PARTIALLY_SETTLED",
        };
        return jsonResponse(currentRecordA);
      }
      if (
        url === `/api/v1/financial-records/${RECORD_B_ID}/settlements/${SETTLEMENT_ID}/reverse` &&
        init?.method === "POST"
      ) {
        mutationCalls.push({
          url,
          key: headers["Idempotency-Key"],
          body: JSON.parse(String(init.body)),
        });
        currentRecordB = {
          ...currentRecordB,
          settledAmount: "0.0000",
          openAmount: "4000.0000",
          persistedStatus: "OPEN",
          effectiveStatus: "OPEN",
          settlements: [],
        };
        return jsonResponse(currentRecordB);
      }
      if (url === `/api/v1/financial-records/${RECORD_B_ID}/cancel` && init?.method === "POST") {
        mutationCalls.push({
          url,
          key: headers["Idempotency-Key"],
          body: JSON.parse(String(init.body)),
        });
        currentRecordB = {
          ...currentRecordB,
          openAmount: "0.0000",
          persistedStatus: "CANCELLED",
          effectiveStatus: "CANCELLED",
        };
        return jsonResponse(currentRecordB);
      }
      if (url.startsWith("/api/v1/financial-parties")) return jsonResponse(PARTIES_PAGE);
      if (url.startsWith("/api/v1/financial-categories")) return jsonResponse(CATEGORIES_PAGE);
      if (url.startsWith("/api/v1/cost-centers")) return jsonResponse(COST_CENTERS_PAGE);
      if (url.startsWith("/api/v1/financial-accounts")) return jsonResponse(ACCOUNTS_PAGE);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    await screen.findByText("Titulo Alfa Energia");

    // Baixa parcial no Título A
    const rowA = screen.getByText("Titulo Alfa Energia").closest("tr")!;
    fireEvent.click(within(rowA).getByRole("button", { name: "Baixar" }));
    const settleDialog = await screen.findByRole("dialog");
    fireEvent.change(within(settleDialog).getByLabelText("Valor da baixa"), {
      target: { value: "500.00" },
    });
    fireEvent.click(within(settleDialog).getByRole("button", { name: "Confirmar baixa" }));
    expect(await screen.findByText("Baixa financeira registrada com sucesso.")).toBeInTheDocument();

    // Abre detalhe do Título B, estorna baixa e depois cancela o título
    const rowB = screen.getByText("Titulo Beta Consultoria").closest("tr")!;
    fireEvent.click(within(rowB).getByRole("button", { name: "Detalhes" }));
    const drawer = await screen.findByRole("region", { name: "Detalhes do título financeiro" });
    expect(await within(drawer).findByText("Baixas registradas (1)")).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole("button", { name: "Estornar" }));
    fireEvent.change(within(drawer).getByLabelText("Justificativa do estorno"), {
      target: { value: "PIX devolvido pelo banco" },
    });
    fireEvent.click(within(drawer).getByRole("button", { name: "Confirmar estorno" }));
    expect(await screen.findByText("Estorno de baixa registrado com sucesso.")).toBeInTheDocument();

    // Agora Título B está OPEN com settled=0 -> botão Cancelar título habilitado
    fireEvent.click(await within(drawer).findByRole("button", { name: "Cancelar título" }));
    fireEvent.change(within(drawer).getByLabelText("Motivo do cancelamento"), {
      target: { value: "Lançamento duplicado" },
    });
    fireEvent.click(within(drawer).getByRole("button", { name: "Confirmar cancelamento" }));
    expect(await screen.findByText("Título financeiro cancelado com sucesso.")).toBeInTheDocument();

    expect(mutationCalls).toHaveLength(3);
    for (const call of mutationCalls) {
      expect(call.key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    }
  });

  it("protege detalhe/timeline contra condição de corrida Título A -> Título B", async () => {
    let resolveRecordA!: (value: Response) => void;
    let abortedA = false;

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return Promise.resolve(jsonResponse(makeIdentity(["financial.read"])));
      }
      if (url === "/api/v1/financial-summary") return Promise.resolve(jsonResponse(SUMMARY_A));
      if (url.startsWith("/api/v1/financial-records?")) {
        return Promise.resolve(
          jsonResponse({
            items: [RECORD_A, RECORD_B],
            pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
          }),
        );
      }
      if (url === `/api/v1/financial-records/${RECORD_A_ID}`) {
        init?.signal?.addEventListener("abort", () => {
          abortedA = true;
        });
        return new Promise<Response>((resolve) => {
          resolveRecordA = resolve;
        });
      }
      if (url === `/api/v1/financial-records/${RECORD_B_ID}`) {
        return Promise.resolve(jsonResponse(RECORD_B));
      }
      if (url.includes(`financialRecordId=${RECORD_A_ID}`)) {
        return new Promise<Response>(() => {});
      }
      if (url.includes(`financialRecordId=${RECORD_B_ID}`)) {
        return Promise.resolve(
          jsonResponse({
            items: [
              {
                id: "ev-b",
                tenantId: TENANT_ID,
                companyId: COMPANY_A_ID,
                branchId: null,
                financialRecordId: RECORD_B_ID,
                eventType: "RECEIPT",
                amount: "4000.0000",
                payload: { note: "Recebimento integral" },
                actorUserId: null,
                occurredAt: "2026-12-01T14:00:00Z",
              },
            ],
            pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
          }),
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    await screen.findByText("Titulo Alfa Energia");

    // Clica em Detalhes de A e imediatamente em Detalhes de B
    const rowA = screen.getByText("Titulo Alfa Energia").closest("tr")!;
    const rowB = screen.getByText("Titulo Beta Consultoria").closest("tr")!;
    fireEvent.click(within(rowA).getByRole("button", { name: "Detalhes" }));
    fireEvent.click(within(rowB).getByRole("button", { name: "Detalhes" }));

    const drawer = await screen.findByRole("region", { name: "Detalhes do título financeiro" });
    expect(await within(drawer).findByText("Cliente Beta S.A.")).toBeInTheDocument();
    expect(abortedA).toBe(true);

    // Resposta atrasada de A chega depois de B — não pode sobrescrever B
    resolveRecordA(jsonResponse(RECORD_A));
    await waitFor(() => {
      expect(within(drawer).getByText("Cliente Beta S.A.")).toBeInTheDocument();
      expect(within(drawer).queryByText("Fornecedor Alfa Ltda")).not.toBeInTheDocument();
    });
  });

  it("aplica modo somente leitura via identity.activeContext.permissions sem vazar permissões no localStorage", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["financial.read", "catalog.read"]));
      }
      if (url === "/api/v1/financial-summary") return jsonResponse(SUMMARY_A);
      if (url.startsWith("/api/v1/financial-records?")) {
        return jsonResponse({
          items: [RECORD_A],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === `/api/v1/financial-records/${RECORD_A_ID}`) return jsonResponse(RECORD_A);
      if (url.startsWith("/api/v1/financial-events")) {
        return jsonResponse({ items: [], pageInfo: { limit: 50, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/financial-parties")) return jsonResponse(PARTIES_PAGE);
      if (url.startsWith("/api/v1/financial-categories")) return jsonResponse(CATEGORIES_PAGE);
      if (url.startsWith("/api/v1/cost-centers")) return jsonResponse(COST_CENTERS_PAGE);
      if (url.startsWith("/api/v1/financial-accounts")) return jsonResponse(ACCOUNTS_PAGE);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);

    expect(await screen.findByText(/Modo somente leitura:/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Novo título" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Baixar" })).not.toBeInTheDocument();

    // Verifica Zero-Trust no localStorage: apenas tenantId, companyId, branchId
    const stored = window.localStorage.getItem("clareza.navigation.context.v1");
    expect(stored).not.toBeNull();
    expect(stored).not.toContain("permissions");
    expect(stored).not.toContain("roleCode");
    expect(stored).not.toContain("financial.read");

    // Aba de Conciliação Bancária (CLZ-019) integrada e respeitando permissões Zero-Trust
    fireEvent.click(screen.getByRole("tab", { name: "Conciliação Bancária" }));
    expect(
      await screen.findByText("Acesso à conciliação bancária restrito"),
    ).toBeInTheDocument();
  });

  it("reconhece permissões legadas do banco e isola escrita/baixa AP (payables.manage) de AR (receivables.view)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return jsonResponse(
          makeIdentity([
            "companies.view",
            "financial.view",
            "payables.view",
            "payables.manage",
            "receivables.view",
          ]),
        );
      }
      if (url === "/api/v1/financial-summary") return jsonResponse(SUMMARY_A);
      if (url.startsWith("/api/v1/financial-records?")) {
        return jsonResponse({
          items: [RECORD_A, RECORD_B],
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

    const rowPayable = (await screen.findByText(RECORD_A.description)).closest("tr")!;
    const rowReceivable = (await screen.findByText(RECORD_B.description)).closest("tr")!;

    // Pode baixar PAYABLE, mas NÃO pode baixar RECEIVABLE
    expect(within(rowPayable).getByRole("button", { name: "Baixar" })).toBeInTheDocument();
    expect(within(rowReceivable).queryByRole("button", { name: "Baixar" })).not.toBeInTheDocument();

    // No modal de criação, apenas PAYABLE está disponível
    fireEvent.click(screen.getByRole("button", { name: "Novo título" }));
    const typeSelect = await screen.findByLabelText("Tipo de título");
    expect(within(typeSelect).getByRole("option", { name: /PAYABLE/ })).toBeInTheDocument();
    expect(within(typeSelect).queryByRole("option", { name: /RECEIVABLE/ })).not.toBeInTheDocument();
  });

  it("impede seleção de 'Todas as unidades' para usuário com escopo exclusivo BRANCH sem filial selecionada", async () => {
    const branchScopedIdentity: IdentitySummary = {
      ...makeIdentity(["financial.read", "catalog.read"]),
      activeContext: {
        ...makeIdentity(["financial.read", "catalog.read"]).activeContext,
        branchId: null,
        branchName: null,
        roleCode: "BRANCH",
        tenantWideAccess: false,
        allowedCompanyIds: [],
        allowedBranchIds: [BRANCH_1_ID],
      },
      requiresSelection: true,
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") return jsonResponse(branchScopedIdentity);
      throw new Error(`Não deve chamar API de negócio sem filial selecionada: ${url}`);
    });

    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Selecione uma unidade autorizada" }),
    ).toBeInTheDocument();
    const branchSelect = screen.getByLabelText("Unidade");
    expect(
      within(branchSelect).queryByRole("option", { name: "Todas as unidades autorizadas" }),
    ).not.toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
