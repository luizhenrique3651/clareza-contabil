import type { CursorPageResponse } from "@/features/financial/types";

export type BankAccountType = "CHECKING" | "SAVINGS" | "PAYMENT";
export type StatementFormat = "OFX" | "CSV";
export type BankTransactionDirection = "CREDIT" | "DEBIT";
export type BankTransactionStatus = "UNMATCHED" | "RECONCILED";
export type ReconciliationStatusFilter = "MATCHED" | "UNDONE" | "ACTIVE" | "REVERSED";

export interface BankAccountView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  bankCode: string;
  bankName: string;
  agencyNumber: string | null;
  accountNumber: string;
  accountType: BankAccountType | string;
  currencyCode: string;
  initialBalance: string;
  status: string;
  createdAt: string;
}

export interface CreateBankAccountRequest {
  branchId?: string | null;
  bankCode: string;
  bankName: string;
  agencyNumber?: string | null;
  accountNumber: string;
  accountType: BankAccountType;
  initialBalance?: string | null;
}

export interface BankStatementImportView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  bankAccountId: string;
  format: StatementFormat | string;
  fileName: string;
  sourceChecksum: string;
  importOutcome: string;
  totalLines: number;
  insertedLines: number;
  duplicateLines: number;
  importedAt: string;
}

export interface CreateStatementImportRequest {
  bankAccountId: string;
  format: StatementFormat;
  fileName: string;
  content: string;
}

export interface ReconciliationSuggestionView {
  financialRecordId: string;
  recordType: "PAYABLE" | "RECEIVABLE" | string;
  description: string;
  partyName: string | null;
  dueDate: string;
  openAmount: string;
  score: number;
  reasons: string[];
}

export interface BankTransactionView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  bankAccountId: string;
  statementImportId: string;
  postedDate: string;
  direction: BankTransactionDirection | string;
  amount: string;
  description: string;
  externalReference: string | null;
  movementHash: string;
  reconciliationStatus: BankTransactionStatus | string;
  activeReconciliationId: string | null;
  suggestions: ReconciliationSuggestionView[];
  createdAt: string;
}

export interface BankReconciliationView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  bankTransactionId: string;
  financialRecordId: string;
  settlementId: string | null;
  matchedAmount: string;
  status: string;
  notes: string | null;
  matchedByUserId: string | null;
  matchedAt: string;
  undoneAt: string | null;
  undoReason: string | null;
}

export interface MatchReconciliationRequest {
  bankTransactionId: string;
  financialRecordId: string;
  notes?: string | null;
}

export interface UndoReconciliationRequest {
  reason: string;
}

export interface ReconciliationContextKey {
  tenantId: string;
  companyId: string;
  branchId: string | null;
}

export type BankAccountPage = CursorPageResponse<BankAccountView>;
export type BankStatementImportPage = CursorPageResponse<BankStatementImportView>;
export type BankTransactionPage = CursorPageResponse<BankTransactionView>;
export type BankReconciliationPage = CursorPageResponse<BankReconciliationView>;
