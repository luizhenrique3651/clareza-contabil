export interface PageInfo {
  limit: number;
  hasNextPage: boolean;
  nextCursor: string | null;
}

export interface CursorPageResponse<T> {
  items: T[];
  pageInfo: PageInfo;
}

export type PartyRole = "CUSTOMER" | "SUPPLIER" | "BOTH" | "OTHER";
export type CategoryKind = "REVENUE" | "EXPENSE" | "PAYABLE" | "RECEIVABLE" | "BOTH";
export type FinancialAccountType = "CASH" | "CHECKING" | "SAVINGS" | "PAYMENT" | "OTHER";
export type FinancialRecordType = "PAYABLE" | "RECEIVABLE";
export type FinancialEffectiveStatus =
  | "OPEN"
  | "PARTIALLY_SETTLED"
  | "SETTLED"
  | "OVERDUE"
  | "CANCELLED";
export type PaymentMethod =
  | "PIX"
  | "BOLETO"
  | "TED"
  | "BANK_DEBIT"
  | "CASH"
  | "CARD"
  | "OTHER";

export interface PartyView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  code: string;
  legalName: string;
  tradeName: string;
  documentType: string | null;
  documentNumber: string | null;
  partyRole: PartyRole;
  email: string | null;
  status: string;
  createdAt: string;
}

export interface CreatePartyRequest {
  branchId?: string | null;
  code?: string | null;
  legalName: string;
  tradeName?: string | null;
  documentNumber: string;
  partyRole: PartyRole;
  email?: string | null;
}

export interface FinancialCategoryView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  code: string;
  name: string;
  kind: string;
  direction: string;
  accountingAccountId?: string | null;
  status: string;
  createdAt: string;
}

export interface CreateCategoryRequest {
  branchId?: string | null;
  code: string;
  name: string;
  kind: CategoryKind;
  accountingAccountId?: string | null;
}

export interface CostCenterView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  code: string;
  name: string;
  status: string;
  createdAt: string;
}

export interface CreateCostCenterRequest {
  branchId?: string | null;
  code: string;
  name: string;
}

export interface FinancialAccountView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  code: string;
  name: string;
  type: FinancialAccountType;
  currencyCode: string;
  accountingAccountId?: string | null;
  status: string;
  createdAt: string;
}

export interface CreateFinancialAccountRequest {
  branchId?: string | null;
  code: string;
  name: string;
  type: FinancialAccountType;
  currencyCode?: string;
  accountingAccountId?: string | null;
}

export interface FinancialSettlementView {
  id: string;
  financialRecordId: string;
  settlementDate: string;
  amount: string;
  paymentMethod: PaymentMethod | string;
  bankReference: string | null;
  notes: string | null;
  createdAt: string;
}

export interface FinancialRecordView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  partyId: string | null;
  partyName: string;
  categoryId: string | null;
  categoryName: string | null;
  costCenterId: string | null;
  costCenterName: string | null;
  recordType: FinancialRecordType;
  description: string;
  documentNumber: string | null;
  issueDate: string;
  competenceDate: string;
  dueDate: string;
  principalAmount: string;
  discountAmount: string;
  interestAmount: string;
  fineAmount: string;
  totalAmount: string;
  settledAmount: string;
  openAmount: string;
  persistedStatus: string;
  effectiveStatus: FinancialEffectiveStatus;
  createdAt: string;
  settlements: FinancialSettlementView[];
}

export interface CreateFinancialRecordRequest {
  branchId?: string | null;
  partyId: string | null;
  categoryId: string;
  costCenterId?: string | null;
  recordType: FinancialRecordType;
  description: string;
  documentNumber?: string | null;
  issueDate: string;
  competenceDate?: string | null;
  dueDate: string;
  principalAmount: string;
  discountAmount?: string | null;
  interestAmount?: string | null;
  fineAmount?: string | null;
  counterpartyName?: string | null;
  currencyCode?: string;
}

export interface CreateSettlementRequest {
  settlementDate: string;
  amount: string;
  paymentMethod: PaymentMethod;
  bankReference?: string | null;
  notes?: string | null;
  financialAccountId?: string | null;
  interestAmount?: string | null;
  fineAmount?: string | null;
  discountAmount?: string | null;
}

export interface ReverseSettlementRequest {
  reason: string;
  occurredAt?: string | null;
}

export interface CancelFinancialRecordRequest {
  reason: string;
}

export interface FinancialEventView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  financialRecordId: string;
  eventType: string;
  amount: string;
  payload: Record<string, unknown>;
  actorUserId: string | null;
  occurredAt: string;
}

export interface FinancialSummaryView {
  companyId: string;
  branchId: string | null;
  referenceDateManaus: string;
  openPayables: string;
  overduePayables: string;
  settledPayables: string;
  openReceivables: string;
  overdueReceivables: string;
  settledReceivables: string;
  projectedNetBalance: string;
}

export interface FinancialContextKey {
  tenantId: string;
  companyId: string;
  branchId: string | null;
}

export interface FinancialRecordsFilter {
  type?: FinancialRecordType | "";
  status?: FinancialEffectiveStatus | "";
  cursor?: string | null;
  limit?: number;
}
