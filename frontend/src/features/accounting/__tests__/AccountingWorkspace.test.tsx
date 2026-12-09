import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
const COMPANY_A_ID = "22222222-2222-2222-2222-222222222222";
const COMPANY_B_ID = "33333333-3333-3333-3333-333333333333";
const BRANCH_ID = "44444444-4444-4444-4444-444444444444";
const ACCT_CAIXA_ID = "a1111111-1111-1111-1111-111111111111";
const ACCT_CAPITAL_ID = "a2222222-2222-2222-2222-222222222222";
const ENTRY_A_ID = "e1111111-1111-1111-1111-111111111111";
const ENTRY_B_ID = "e2222222-2222-2222-2222-222222222222";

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

const ACCOUNT_CAIXA: AccountingAccountView = {
  id: ACCT_CAIXA_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_A_ID,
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
  companyId: COMPANY_A_ID,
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

const ENTRY_A_SUMMARY: JournalEntrySummaryView = {
  id: ENTRY_A_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_A_ID,
  branchId: null,
  entryNumber: "JE-202612-000001",
  entryDate: "2026-12-06",
  description: "Rascunho Alfa",
  sourceType: "MANUAL",
  sourceId: null,
  status: "DRAFT",
  postedAt: null,
  reversesEntryId: null,
  totalDebit: "1000.0000",
  totalCredit: "1000.0000",
  lineCount: 2,
  createdById: "99999999-9999-9999-9999-999999999999",
  createdAt: "2026-12-06T10:00:00Z",
};

const ENTRY_B_SUMMARY: JournalEntrySummaryView = {
  ...ENTRY_A_SUMMARY,
  id: ENTRY_B_ID,
  entryNumber: "JE-202612-000002",
  description: "Lançamento Beta Postado",
  status: "POSTED",
  postedAt: "2026-12-06T11:00:00Z",
};

const ENTRY_A_DETAIL: JournalEntryDetailView = {
  ...ENTRY_A_SUMMARY,
  lines: [
    {
      id: "l1",
      lineNumber: 1,
      accountId: ACCT_CAIXA_ID,
      accountCode: "1.1.01.001",
      accountName: "Caixa Geral",
      costCenterId: null,
      costCenterCode: null,
      description: "Entrada caixa",
      debit: "1000.0000",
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
      description: "Integralização",
      debit: "0.0000",
      credit: "1000.0000",
    },
  ],
};

const ENTRY_B_DETAIL: JournalEntryDetailView = {
  ...ENTRY_B_SUMMARY,
  lines: ENTRY_A_DETAIL.lines,
};

const PERIOD_CLOSED: AccountingPeriodView = {
  id: "p1",
  tenantId: TENANT_ID,
  companyId: COMPANY_A_ID,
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

describe("AccountingWorkspace (CLZ-020)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("cria conta contábil e lançamento com validação em tempo real de partidas dobradas (BigInt escala 4)", async () => {
    const postCalls: Array<{ url: string; key: string | undefined }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["accounting.manage"]));
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;

      if (url.startsWith("/api/v1/accounting/accounts") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          items: [ACCOUNT_CAIXA, ACCOUNT_CAPITAL],
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === "/api/v1/accounting/accounts" && init?.method === "POST") {
        postCalls.push({ url, key: headers["Idempotency-Key"] });
        return jsonResponse(ACCOUNT_CAIXA, 201);
      }
      if (url.startsWith("/api/v1/accounting/entries") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          items: [ENTRY_A_SUMMARY],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === "/api/v1/accounting/entries" && init?.method === "POST") {
        postCalls.push({ url, key: headers["Idempotency-Key"] });
        return jsonResponse(ENTRY_A_DETAIL, 201);
      }
      if (url.startsWith("/api/v1/accounting/periods")) {
        return jsonResponse({ items: [PERIOD_CLOSED] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Contabilidade" }));
    expect(await screen.findByText("1.1.01.001")).toBeInTheDocument();

    // Cria conta contábil
    fireEvent.click(screen.getByRole("button", { name: "Nova conta contábil" }));
    const accDialog = await screen.findByRole("dialog");
    fireEvent.change(within(accDialog).getByLabelText("Código contábil"), {
      target: { value: "1.1.01.002" },
    });
    fireEvent.change(within(accDialog).getByLabelText("Nome da conta"), {
      target: { value: "Banco Conta Movimento" },
    });
    fireEvent.click(within(accDialog).getByRole("button", { name: "Cadastrar conta" }));
    expect(await screen.findByText("Conta contábil cadastrada com sucesso.")).toBeInTheDocument();

    // Cria lançamento com barra de balanceamento em tempo real
    fireEvent.click(screen.getByRole("button", { name: "Novo lançamento" }));
    const jeDialog = await screen.findByRole("dialog");

    fireEvent.change(within(jeDialog).getByLabelText("Descrição do lançamento"), {
      target: { value: "Integralização de capital" },
    });
    fireEvent.change(within(jeDialog).getByLabelText("Conta da linha 1"), {
      target: { value: ACCT_CAIXA_ID },
    });
    fireEvent.change(within(jeDialog).getByLabelText("Débito da linha 1"), {
      target: { value: "1000.00" },
    });
    fireEvent.change(within(jeDialog).getByLabelText("Conta da linha 2"), {
      target: { value: ACCT_CAPITAL_ID },
    });
    fireEvent.change(within(jeDialog).getByLabelText("Crédito da linha 2"), {
      target: { value: "900.00" },
    });

    // Desbalanceado -> botão Salvar lançamento desabilitado
    expect(within(jeDialog).getByText("Desbalanceado")).toBeInTheDocument();
    expect(within(jeDialog).getByRole("button", { name: "Salvar lançamento" })).toBeDisabled();

    // Ajusta crédito para 1000.00 -> Balanceado
    fireEvent.change(within(jeDialog).getByLabelText("Crédito da linha 2"), {
      target: { value: "1000.00" },
    });
    expect(within(jeDialog).getByText("Balanceado")).toBeInTheDocument();
    const saveBtn = within(jeDialog).getByRole("button", { name: "Salvar lançamento" });
    expect(saveBtn).toBeEnabled();

    fireEvent.click(saveBtn);
    expect(
      await screen.findByText("Lançamento contábil criado e postado com sucesso."),
    ).toBeInTheDocument();

    expect(postCalls).toHaveLength(2);
    for (const c of postCalls) {
      expect(c.key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    }
  });

  it("executa postagem, estorno, proteção contra corrida A->B no detalhe e fechamento/reabertura de período", async () => {
    let resolveEntryA!: (res: Response) => void;
    let abortedA = false;
    let entryBState: JournalEntryDetailView = { ...ENTRY_B_DETAIL };

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return Promise.resolve(jsonResponse(makeIdentity(["accounting.manage"])));
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return Promise.resolve(fin);

      if (url.startsWith("/api/v1/accounting/accounts")) {
        return Promise.resolve(
          jsonResponse({
            items: [ACCOUNT_CAIXA, ACCOUNT_CAPITAL],
            pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
          }),
        );
      }
      if (url.startsWith("/api/v1/accounting/entries?")) {
        return Promise.resolve(
          jsonResponse({
            items: [ENTRY_A_SUMMARY, ENTRY_B_SUMMARY],
            pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
          }),
        );
      }
      if (url === `/api/v1/accounting/entries/${ENTRY_A_ID}` && (!init?.method || init.method === "GET")) {
        init?.signal?.addEventListener("abort", () => {
          abortedA = true;
        });
        return new Promise<Response>((resolve) => {
          resolveEntryA = resolve;
        });
      }
      if (url === `/api/v1/accounting/entries/${ENTRY_B_ID}` && (!init?.method || init.method === "GET")) {
        return Promise.resolve(jsonResponse(entryBState));
      }
      if (url === `/api/v1/accounting/entries/${ENTRY_B_ID}/reverse` && init?.method === "POST") {
        entryBState = { ...entryBState, status: "REVERSED" };
        return Promise.resolve(jsonResponse(entryBState, 201));
      }
      if (url.startsWith("/api/v1/accounting/periods") && (!init?.method || init.method === "GET")) {
        return Promise.resolve(jsonResponse({ items: [PERIOD_CLOSED] }));
      }
      if (url === "/api/v1/accounting/periods/2026/12/close" && init?.method === "POST") {
        return Promise.resolve(
          jsonResponse({ ...PERIOD_CLOSED, id: "p2", month: 12 }),
        );
      }
      if (url === "/api/v1/accounting/periods/2026/11/reopen" && init?.method === "POST") {
        return Promise.resolve(
          jsonResponse({
            ...PERIOD_CLOSED,
            status: "REOPENED",
            reopenReason: "Ajuste fiscal obrigatório",
          }),
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Contabilidade" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Lançamentos (Diário)" }));

    expect(await screen.findByText("Rascunho Alfa")).toBeInTheDocument();

    // Corrida A -> B no detalhe
    const rowA = screen.getByText("Rascunho Alfa").closest("tr")!;
    const rowB = screen.getByText("Lançamento Beta Postado").closest("tr")!;
    fireEvent.click(within(rowA).getByRole("button", { name: "Detalhes" }));
    fireEvent.click(within(rowB).getByRole("button", { name: "Detalhes" }));

    const drawer = await screen.findByRole("region", { name: "Detalhes do lançamento contábil" });
    expect(await within(drawer).findByText(/JE-202612-000002/)).toBeInTheDocument();
    expect(abortedA).toBe(true);

    resolveEntryA(jsonResponse(ENTRY_A_DETAIL));
    await waitFor(() => {
      expect(within(drawer).getByText(/JE-202612-000002/)).toBeInTheDocument();
      expect(within(drawer).queryByText(/JE-202612-000001/)).not.toBeInTheDocument();
    });

    // Estorna lançamento B
    fireEvent.click(within(drawer).getByRole("button", { name: "Estornar lançamento" }));
    fireEvent.change(within(drawer).getByLabelText("Motivo do estorno contábil"), {
      target: { value: "Lançamento em conta incorreta" },
    });
    fireEvent.click(within(drawer).getByRole("button", { name: "Confirmar estorno" }));
    expect(await screen.findByText("Estorno contábil registrado com sucesso.")).toBeInTheDocument();

    // Períodos contábeis: fechar 12/2026 e reabrir 11/2026 (exige >= 10 chars)
    fireEvent.click(screen.getByRole("tab", { name: "Períodos Contábeis" }));
    expect(await screen.findByText("11/2026")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Fechar competência" }));
    expect(await screen.findByText("Competência 12/2026 fechada com sucesso.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reabrir" }));
    const reopenDialog = await screen.findByRole("dialog");
    fireEvent.change(within(reopenDialog).getByLabelText("Justificativa de reabertura"), {
      target: { value: "curto" },
    });
    fireEvent.click(within(reopenDialog).getByRole("button", { name: "Confirmar reabertura" }));
    expect(
      await within(reopenDialog).findByText(
        "A justificativa de reabertura deve ter ao menos 10 caracteres.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(within(reopenDialog).getByLabelText("Justificativa de reabertura"), {
      target: { value: "Ajuste fiscal obrigatório" },
    });
    fireEvent.click(within(reopenDialog).getByRole("button", { name: "Confirmar reabertura" }));
    expect(await screen.findByText("Competência 11/2026 reaberta com sucesso.")).toBeInTheDocument();
  });

  it("bloqueia mutações de empresa para escopo BRANCH, aplica modo somente leitura Zero-Trust e reseta estado ao trocar empresa", async () => {
    let activeCompany = COMPANY_A_ID;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url === "/api/v1/me") {
        activeCompany = headers["X-Clareza-Company-Id"] || activeCompany;
        // Modo somente leitura (accounting.view) em escopo BRANCH com filial selecionada
        return jsonResponse(
          makeIdentity(["accounting.view"], {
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
        return jsonResponse({
          items: [ACCOUNT_CAIXA],
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/accounting/entries")) {
        return jsonResponse({
          items: [],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/accounting/periods")) {
        return jsonResponse({ items: [PERIOD_CLOSED] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Contabilidade" }));

    expect(await screen.findByText(/Modo somente leitura:/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nova conta contábil" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Novo lançamento" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Períodos Contábeis" }));
    expect(await screen.findByText("11/2026")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fechar competência" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reabrir" })).not.toBeInTheDocument();

    // Troca de empresa reseta contexto
    fireEvent.change(screen.getByLabelText("Empresa ativa"), { target: { value: COMPANY_B_ID } });
    await waitFor(() => {
      expect(screen.getByText(/Contexto: Mourão Comércio/)).toBeInTheDocument();
    });
  });
});
