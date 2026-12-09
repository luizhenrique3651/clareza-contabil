import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";
import type {
  BankAccountView,
  BankReconciliationView,
  BankStatementImportView,
  BankTransactionView,
} from "@/features/reconciliation/types";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_ID = "22222222-2222-2222-2222-222222222222";
const BRANCH_ID = "44444444-4444-4444-4444-444444444444";
const BANK_ACCOUNT_ID = "88888888-8888-8888-8888-888888888881";
const IMPORT_ID = "88888888-8888-8888-8888-888888888882";
const TX_1_ID = "88888888-8888-8888-8888-888888888883";
const TX_2_ID = "88888888-8888-8888-8888-888888888884";
const FIN_REC_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const REC_ID = "99999999-9999-9999-9999-999999999991";

function makeIdentity(permissions: string[], overrides?: Partial<IdentitySummary["activeContext"]>): IdentitySummary {
  return {
    user: {
      id: "99999999-9999-9999-9999-999999999999",
      email: "tesouraria@mouraoclareza.com.br",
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
        id: COMPANY_ID,
        tenantId: TENANT_ID,
        legalName: "Mourão Serviços Ltda",
        tradeName: "Mourão Serviços",
        taxId: "12345678000190",
        roleCode: "FINANCE_MANAGER",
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
      roleCode: "FINANCE_MANAGER",
      tenantWideAccess: true,
      allowedCompanyIds: [COMPANY_ID],
      allowedBranchIds: [BRANCH_ID],
      permissions,
      ...overrides,
    },
    requiresSelection: false,
  };
}

const BANK_ACCOUNT: BankAccountView = {
  id: BANK_ACCOUNT_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  branchId: null,
  bankCode: "001",
  bankName: "Banco do Brasil",
  agencyNumber: "0001",
  accountNumber: "12345-6",
  accountType: "CHECKING",
  currencyCode: "BRL",
  initialBalance: "10000.0000",
  status: "ACTIVE",
  createdAt: "2026-12-01T10:00:00Z",
};

const STATEMENT_IMPORT: BankStatementImportView = {
  id: IMPORT_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  branchId: null,
  bankAccountId: BANK_ACCOUNT_ID,
  format: "OFX",
  fileName: "extrato-dez.ofx",
  sourceChecksum: "abc123",
  importOutcome: "NEW_IMPORT",
  totalLines: 2,
  insertedLines: 2,
  duplicateLines: 0,
  importedAt: "2026-12-06T12:00:00Z",
};

const TX_UNMATCHED: BankTransactionView = {
  id: TX_1_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  branchId: null,
  bankAccountId: BANK_ACCOUNT_ID,
  statementImportId: IMPORT_ID,
  postedDate: "2026-12-06",
  direction: "DEBIT",
  amount: "1500.0000",
  description: "PIX ENVIADO FORNECEDOR ALFA",
  externalReference: "E2E-123",
  movementHash: "hash-1",
  reconciliationStatus: "UNMATCHED",
  activeReconciliationId: null,
  suggestions: [
    {
      financialRecordId: FIN_REC_ID,
      recordType: "PAYABLE",
      description: "Titulo Alfa Energia",
      partyName: "Fornecedor Alfa Ltda",
      dueDate: "2026-12-10",
      openAmount: "1500.0000",
      score: 95,
      reasons: ["EXACT_AMOUNT", "PARTY_MATCH"],
    },
  ],
  createdAt: "2026-12-06T12:00:00Z",
};

const TX_MATCHED: BankTransactionView = {
  ...TX_UNMATCHED,
  id: TX_2_ID,
  description: "TED RECEBIDA CLIENTE BETA",
  direction: "CREDIT",
  amount: "2500.0000",
  reconciliationStatus: "RECONCILED",
  activeReconciliationId: REC_ID,
  suggestions: [],
};

const RECONCILIATION_ITEM: BankReconciliationView = {
  id: REC_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  branchId: null,
  bankTransactionId: TX_2_ID,
  financialRecordId: FIN_REC_ID,
  settlementId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
  matchedAmount: "2500.0000",
  status: "MATCHED",
  notes: "Conciliação automática",
  matchedByUserId: "99999999-9999-9999-9999-999999999999",
  matchedAt: "2026-12-06T13:00:00Z",
  undoneAt: null,
  undoReason: null,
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

describe("ReconciliationWorkspace (CLZ-019)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("cadastra conta bancária, bloqueia duplo submit com Idempotency-Key estável, valida arquivo vazio/>1MiB e importa OFX", async () => {
    let postAccountCalls = 0;
    let resolveAccountPost!: (res: Response) => void;
    let importHeaders: Record<string, string> = {};

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["financial.view", "financial.manage"]));
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;

      if (url.startsWith("/api/v1/bank-accounts") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          items: [BANK_ACCOUNT],
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === "/api/v1/bank-accounts" && init?.method === "POST") {
        postAccountCalls += 1;
        return new Promise<Response>((resolve) => {
          resolveAccountPost = resolve;
        });
      }
      if (url.startsWith("/api/v1/bank-statement-imports") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          items: [STATEMENT_IMPORT],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url === "/api/v1/bank-statement-imports" && init?.method === "POST") {
        importHeaders = headers;
        return jsonResponse(STATEMENT_IMPORT, 201);
      }
      if (url.startsWith("/api/v1/bank-transactions")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/reconciliations")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Conciliação Bancária" }));
    expect(await screen.findByText("extrato-dez.ofx")).toBeInTheDocument();

    // Cadastro de conta bancária + bloqueio de duplo submit
    fireEvent.click(screen.getByRole("button", { name: "Nova conta bancária" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Código do banco"), { target: { value: "001" } });
    fireEvent.change(within(dialog).getByLabelText("Nome do banco"), {
      target: { value: "Banco do Brasil" },
    });
    fireEvent.change(within(dialog).getByLabelText("Número da conta"), {
      target: { value: "12345-6" },
    });

    const submitBtn = within(dialog).getByRole("button", { name: "Cadastrar conta" });
    fireEvent.click(submitBtn);
    await waitFor(() => expect(postAccountCalls).toBe(1));
    expect(within(dialog).getByRole("button", { name: "Cadastrando..." })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cadastrando..." }));
    expect(postAccountCalls).toBe(1);

    resolveAccountPost(jsonResponse(BANK_ACCOUNT, 201));
    expect(await screen.findByText("Conta bancária cadastrada com sucesso.")).toBeInTheDocument();

    // Seleciona conta bancária para importar extrato
    fireEvent.change(screen.getByLabelText("Conta bancária"), {
      target: { value: BANK_ACCOUNT_ID },
    });

    const fileInput = screen.getByLabelText("Arquivo de extrato");

    // Rejeita arquivo vazio
    const emptyFile = new File([""], "vazio.ofx", { type: "application/x-ofx" });
    fireEvent.change(fileInput, { target: { files: [emptyFile] } });
    expect(await screen.findByText("O arquivo de extrato está vazio.")).toBeInTheDocument();

    // Rejeita arquivo > 1 MiB
    const oversizedFile = new File(["x".repeat(1_048_577)], "grande.csv", { type: "text/csv" });
    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
    expect(await screen.findByText("O arquivo excede o limite máximo de 1 MiB.")).toBeInTheDocument();

    // Importa OFX válido
    const validFile = new File(["<OFX><BANKMSGSRSV1></BANKMSGSRSV1></OFX>"], "valido.ofx", {
      type: "application/x-ofx",
    });
    Object.defineProperty(validFile, "text", {
      value: () => Promise.resolve("<OFX><BANKMSGSRSV1></BANKMSGSRSV1></OFX>"),
    });
    fireEvent.change(fileInput, { target: { files: [validFile] } });
    expect(await screen.findByText("Arquivo selecionado: valido.ofx")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Importar extrato" }));
    expect(await screen.findByText(/Extrato importado/)).toBeInTheDocument();
    expect(importHeaders["Idempotency-Key"]).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
  });

  it("lista movimentações com sugestões, concilia 1:1, desfaz conciliação e pagina via keyset", async () => {
    const requestedUrls: string[] = [];
    const postCalls: Array<{ url: string; key: string | undefined }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requestedUrls.push(url);

      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["bank.read", "bank.write", "reconciliation.read", "reconciliation.write"]));
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;

      if (url.startsWith("/api/v1/bank-accounts")) {
        return jsonResponse({
          items: [BANK_ACCOUNT],
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/bank-statement-imports")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/bank-transactions")) {
        if (url.includes("cursor=tx-page-2")) {
          return jsonResponse({
            items: [TX_MATCHED],
            pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
          });
        }
        return jsonResponse({
          items: [TX_UNMATCHED],
          pageInfo: { limit: 25, hasNextPage: true, nextCursor: "tx-page-2" },
        });
      }
      if (url.startsWith("/api/v1/reconciliations/match") && init?.method === "POST") {
        postCalls.push({ url, key: headers["Idempotency-Key"] });
        return jsonResponse(RECONCILIATION_ITEM, 201);
      }
      if (url === `/api/v1/reconciliations/${REC_ID}/undo` && init?.method === "POST") {
        postCalls.push({ url, key: headers["Idempotency-Key"] });
        return jsonResponse({ ...RECONCILIATION_ITEM, status: "UNDONE", undoReason: "Pareamento incorreto" });
      }
      if (url.startsWith("/api/v1/reconciliations")) {
        return jsonResponse({
          items: [RECONCILIATION_ITEM],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Conciliação Bancária" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Movimentações & Sugestões" }));

    expect(await screen.findByText("PIX ENVIADO FORNECEDOR ALFA")).toBeInTheDocument();
    expect(screen.getByText(/95\/100/)).toBeInTheDocument();

    // Concilia sugestão
    fireEvent.click(screen.getByRole("button", { name: "Conciliar" }));
    expect(await screen.findByText("Conciliação bancária realizada com sucesso.")).toBeInTheDocument();

    // Pagina keyset para página 2 (TX_MATCHED com activeReconciliationId)
    fireEvent.click(screen.getByRole("button", { name: "Próxima página" }));
    expect(await screen.findByText("TED RECEBIDA CLIENTE BETA")).toBeInTheDocument();

    // Desfaz via activeReconciliationId
    fireEvent.click(screen.getByRole("button", { name: "Desfazer conciliação" }));
    const undoDialog = await screen.findByRole("dialog");
    fireEvent.change(within(undoDialog).getByLabelText("Motivo do desfazimento"), {
      target: { value: "Pareamento incorreto" },
    });
    fireEvent.click(within(undoDialog).getByRole("button", { name: "Confirmar desfazimento" }));
    expect(await screen.findByText("Conciliação desfeita com sucesso.")).toBeInTheDocument();

    // Troca filtro -> reseta cursor
    fireEvent.change(screen.getByLabelText("Filtrar status da movimentação"), {
      target: { value: "UNMATCHED" },
    });
    await waitFor(() => {
      const filteredCall = [...requestedUrls]
        .reverse()
        .find((u) => u.startsWith("/api/v1/bank-transactions") && u.includes("status=UNMATCHED"));
      expect(filteredCall).toBeDefined();
      expect(filteredCall).not.toContain("cursor=");
    });

    // Verifica Trilha de Conciliações
    fireEvent.click(screen.getByRole("tab", { name: "Trilha de Conciliações" }));
    expect(await screen.findByText("Conciliação automática")).toBeInTheDocument();

    expect(postCalls).toHaveLength(2);
    for (const c of postCalls) {
      expect(c.key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    }
  });

  it("aplica modo somente leitura Zero-Trust e bloqueia queries quando escopo BRANCH está sem filial", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        return jsonResponse(makeIdentity(["bank.read", "reconciliation.read"]));
      }
      const fin = mockBaseFinancialUrls(url);
      if (fin) return fin;
      if (url.startsWith("/api/v1/bank-accounts")) {
        return jsonResponse({
          items: [BANK_ACCOUNT],
          pageInfo: { limit: 50, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/bank-statement-imports")) {
        return jsonResponse({ items: [], pageInfo: { limit: 25, hasNextPage: false, nextCursor: null } });
      }
      if (url.startsWith("/api/v1/bank-transactions")) {
        return jsonResponse({
          items: [TX_UNMATCHED, TX_MATCHED],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/reconciliations")) {
        return jsonResponse({
          items: [RECONCILIATION_ITEM],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Conciliação Bancária" }));

    expect(await screen.findByText(/Modo somente leitura:/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nova conta bancária" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Importar extrato" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Movimentações & Sugestões" }));
    expect(await screen.findByText("PIX ENVIADO FORNECEDOR ALFA")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Conciliar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desfazer conciliação" })).not.toBeInTheDocument();
  });

  it("bloqueia chamadas de conciliação e banco quando escopo BRANCH está sem filial selecionada", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/me") {
        const identity = makeIdentity(["bank.read", "reconciliation.read"], {
          tenantWideAccess: false,
          allowedCompanyIds: [],
          branchId: null,
        });
        return jsonResponse({ ...identity, requiresSelection: true });
      }
      throw new Error(`Não deve chamar API sem filial selecionada: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Conciliação Bancária" }));
    expect(
      await screen.findByRole("heading", { name: "Selecione uma unidade autorizada" }),
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
