import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import type { IdentitySummary } from "@/features/auth/identity-client";
import type {
  BankAccountView,
  BankReconciliationView,
  BankTransactionView,
} from "@/features/reconciliation/types";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const COMPANY_ID = "22222222-2222-2222-2222-222222222222";
const BRANCH_ID = "44444444-4444-4444-4444-444444444444";
const BANK_ACCOUNT_ID = "88888888-8888-8888-8888-888888888881";
const TX_ID = "88888888-8888-8888-8888-888888888884";
const REC_ID = "99999999-9999-9999-9999-999999999991";

function makeIdentity(
  permissions: string[],
  options?: {
    requiresSelection?: boolean;
    branchId?: string | null;
    tenantWideAccess?: boolean;
    allowedCompanyIds?: string[];
  },
): IdentitySummary {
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
      branchId: options?.branchId ?? null,
      branchName: options?.branchId ? "Matriz Manaus" : null,
      roleCode: "FINANCE_MANAGER",
      tenantWideAccess: options?.tenantWideAccess ?? true,
      allowedCompanyIds: options?.allowedCompanyIds ?? [COMPANY_ID],
      allowedBranchIds: [BRANCH_ID],
      permissions,
    },
    requiresSelection: options?.requiresSelection ?? false,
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
  initialBalance: "1000.0000",
  status: "ACTIVE",
  createdAt: "2026-12-01T10:00:00Z",
};

const TX_MATCHED: BankTransactionView = {
  id: TX_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  branchId: null,
  bankAccountId: BANK_ACCOUNT_ID,
  statementImportId: "88888888-8888-8888-8888-888888888882",
  postedDate: "2026-12-06",
  direction: "CREDIT",
  amount: "2500.0000",
  description: "TED RECEBIDA CLIENTE QA",
  externalReference: "TED-QA-1",
  movementHash: "hash-qa-1",
  reconciliationStatus: "MATCHED",
  activeReconciliationId: REC_ID,
  suggestions: [],
  createdAt: "2026-12-06T12:00:00Z",
};

const REC_REVERSED: BankReconciliationView = {
  id: REC_ID,
  tenantId: TENANT_ID,
  companyId: COMPANY_ID,
  branchId: null,
  bankTransactionId: TX_ID,
  financialRecordId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  settlementId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
  matchedAmount: "2500.0000",
  status: "UNDONE",
  notes: "Conciliação QA",
  matchedByUserId: "99999999-9999-9999-9999-999999999999",
  matchedAt: "2026-12-06T13:00:00Z",
  undoneAt: "2026-12-06T13:30:00Z",
  undoReason: "Estorno QA",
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

describe("ReconciliationWorkspace — QA Adversarial & Edge Cases (CLZ-019)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("bloqueia queries de conciliação quando requiresSelection=true (escopo BRANCH sem filial)", async () => {
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url === "/api/v1/me") {
        return jsonResponse(
          makeIdentity(["bank.read", "reconciliation.read"], {
            requiresSelection: true,
            tenantWideAccess: false,
            allowedCompanyIds: [],
          }),
        );
      }
      throw new Error(`Unexpected fetch when requiresSelection=true: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Conciliação Bancária" }));

    expect(
      await screen.findByRole("heading", { name: "Selecione uma unidade autorizada" }),
    ).toBeInTheDocument();
    expect(requestedUrls.some((u) => u.startsWith("/api/v1/bank-"))).toBe(false);
    expect(requestedUrls.some((u) => u.startsWith("/api/v1/reconciliations"))).toBe(false);
  });

  it("valida saldo inicial negativo na conta bancária, motivo curto no undo e filtra trilha REVERSED", async () => {
    let postCalls = 0;
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (init?.method === "POST") {
        postCalls += 1;
      }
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
        return jsonResponse({
          items: [TX_MATCHED],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      if (url.startsWith("/api/v1/reconciliations")) {
        return jsonResponse({
          items: [REC_REVERSED],
          pageInfo: { limit: 25, hasNextPage: false, nextCursor: null },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Conciliação Bancária" }));

    // 1. Saldo inicial negativo na criação de conta bancária
    fireEvent.click(await screen.findByRole("button", { name: "Nova conta bancária" }));
    const accountDialog = await screen.findByRole("dialog");
    fireEvent.change(within(accountDialog).getByLabelText("Código do banco"), { target: { value: "001" } });
    fireEvent.change(within(accountDialog).getByLabelText("Nome do banco"), { target: { value: "Banco do Brasil" } });
    fireEvent.change(within(accountDialog).getByLabelText("Número da conta"), { target: { value: "12345-6" } });
    fireEvent.change(within(accountDialog).getByLabelText("Saldo inicial"), { target: { value: "-10.00" } });
    fireEvent.click(within(accountDialog).getByRole("button", { name: "Cadastrar conta" }));
    expect(await within(accountDialog).findByRole("alert")).toBeInTheDocument();
    fireEvent.click(within(accountDialog).getByRole("button", { name: "Cancelar" }));

    // 2. Motivo < 5 caracteres no desfazimento de conciliação
    fireEvent.click(screen.getByRole("tab", { name: "Movimentações & Sugestões" }));
    fireEvent.click(await screen.findByRole("button", { name: "Desfazer conciliação" }));
    const undoDialog = await screen.findByRole("dialog");
    fireEvent.change(within(undoDialog).getByLabelText("Motivo do desfazimento"), { target: { value: "abc" } });
    fireEvent.click(within(undoDialog).getByRole("button", { name: "Confirmar desfazimento" }));
    expect(await within(undoDialog).findByRole("alert")).toBeInTheDocument();
    fireEvent.click(within(undoDialog).getByRole("button", { name: "Cancelar" }));

    expect(postCalls).toBe(0);

    // 3. Filtro REVERSED na Trilha de Conciliações
    fireEvent.click(screen.getByRole("tab", { name: "Trilha de Conciliações" }));
    fireEvent.change(await screen.findByLabelText("Filtrar status da conciliação"), {
      target: { value: "REVERSED" },
    });

    await waitFor(() => {
      expect(
        requestedUrls.some((u) => u.startsWith("/api/v1/reconciliations") && u.includes("status=REVERSED")),
      ).toBe(true);
    });
    expect(await screen.findByText(/Estorno QA/)).toBeInTheDocument();
  });
});
