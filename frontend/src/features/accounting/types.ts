import type { CursorPageResponse } from "@/features/financial/types";

export type AccountingAccountType =
  | "ASSET"
  | "LIABILITY"
  | "EQUITY"
  | "REVENUE"
  | "COST"
  | "EXPENSE";

export type AccountNormalSide = "DEBIT" | "CREDIT";

export type DreGroup =
  | "GROSS_REVENUE"
  | "REVENUE_DEDUCTIONS"
  | "COGS"
  | "OPERATING_EXPENSES"
  | "FINANCIAL_REVENUE"
  | "FINANCIAL_EXPENSE"
  | "INCOME_TAX";

export type JournalEntryStatus = "DRAFT" | "POSTED" | "REVERSED";
export type AccountingPeriodStatus = "OPEN" | "CLOSED" | "REOPENED";

export interface AccountingAccountView {
  id: string;
  tenantId: string;
  companyId: string;
  parentId: string | null;
  code: string;
  name: string;
  accountType: AccountingAccountType;
  normalSide: AccountNormalSide;
  dreGroup: DreGroup | null;
  isPosting: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface CreateAccountingAccountRequest {
  parentId?: string | null;
  code: string;
  name: string;
  accountType: AccountingAccountType;
  normalSide: AccountNormalSide;
  dreGroup?: DreGroup | null;
  isPosting: boolean;
}

export interface JournalEntryLineView {
  id: string;
  lineNumber: number;
  accountId: string | null;
  accountCode: string;
  accountName: string;
  costCenterId: string | null;
  costCenterCode: string | null;
  description: string | null;
  debit: string;
  credit: string;
}

export interface JournalEntrySummaryView {
  id: string;
  tenantId: string;
  companyId: string;
  branchId: string | null;
  entryNumber: string;
  entryDate: string;
  description: string;
  sourceType: string | null;
  sourceId: string | null;
  status: JournalEntryStatus;
  postedAt: string | null;
  reversesEntryId: string | null;
  totalDebit: string;
  totalCredit: string;
  lineCount: number;
  createdById: string;
  createdAt: string;
}

export interface JournalEntryDetailView extends JournalEntrySummaryView {
  lines: JournalEntryLineView[];
}

export interface CreateJournalEntryLineRequest {
  accountId: string;
  costCenterId?: string | null;
  description?: string | null;
  debit: string;
  credit: string;
}

export interface CreateJournalEntryRequest {
  branchId?: string | null;
  entryNumber?: string | null;
  entryDate: string;
  description: string;
  sourceType?: string | null;
  sourceId?: string | null;
  postImmediately?: boolean;
  lines: CreateJournalEntryLineRequest[];
}

export interface ReverseJournalEntryRequest {
  reason: string;
  reversalDate?: string | null;
  entryNumber?: string | null;
}

export interface AccountingPeriodView {
  id: string;
  tenantId: string;
  companyId: string;
  year: number;
  month: number;
  status: AccountingPeriodStatus;
  closedAt: string | null;
  closedById: string | null;
  reopenedAt: string | null;
  reopenedById: string | null;
  reopenReason: string | null;
  updatedAt: string;
}

export interface AccountingPeriodListResponse {
  items: AccountingPeriodView[];
}

export interface CloseAccountingPeriodRequest {
  note?: string | null;
}

export interface ReopenAccountingPeriodRequest {
  reason: string;
}

export interface AccountingContextKey {
  tenantId: string;
  companyId: string;
  branchId: string | null;
}

export type AccountingPostingRegime = "CASH" | "ACCRUAL";
export type AccountingDataSource = "ACCOUNTING_POSTED" | "EMPTY_NO_POSTINGS";
export type BalanceSide = "DEBIT" | "CREDIT" | "ZERO";

export interface AccountingPostingSettingsView {
  companyId: string;
  autoPostingEnabled: boolean;
  regime: AccountingPostingRegime;
  payablesControlAccountId: string | null;
  receivablesControlAccountId: string | null;
  interestExpenseAccountId: string | null;
  interestRevenueAccountId: string | null;
  discountReceivedAccountId: string | null;
  discountGrantedAccountId: string | null;
  updatedAt: string | null;
}

export interface UpsertAccountingPostingSettingsRequest {
  autoPostingEnabled: boolean;
  regime: AccountingPostingRegime;
  payablesControlAccountId: string | null;
  receivablesControlAccountId: string | null;
  interestExpenseAccountId: string | null;
  interestRevenueAccountId: string | null;
  discountReceivedAccountId: string | null;
  discountGrantedAccountId: string | null;
}

export interface TrialBalanceRowView {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: AccountingAccountType;
  normalSide: AccountNormalSide;
  isPosting: boolean;
  parentId: string | null;
  openingBalance: string;
  openingSide: BalanceSide;
  periodDebit: string;
  periodCredit: string;
  closingBalance: string;
  closingSide: BalanceSide;
}

export interface TrialBalanceReportView {
  companyId: string;
  branchId: string | null;
  fromDate: string;
  toDate: string;
  generatedAt: string;
  dataSource: AccountingDataSource;
  isBalanced: boolean;
  totalOpeningDebit: string;
  totalOpeningCredit: string;
  totalPeriodDebit: string;
  totalPeriodCredit: string;
  totalClosingDebit: string;
  totalClosingCredit: string;
  rows: TrialBalanceRowView[];
}

export interface GeneralLedgerMovementView {
  lineId: string;
  journalEntryId: string;
  entryNumber: string;
  entryDate: string;
  entryStatus: "POSTED" | "REVERSED";
  sourceType: string | null;
  sourceId: string | null;
  reversesEntryId: string | null;
  lineNumber: number;
  description: string;
  costCenterCode: string | null;
  debit: string;
  credit: string;
  runningBalance: string;
  runningSide: BalanceSide;
}

export interface GeneralLedgerReportView {
  companyId: string;
  branchId: string | null;
  account: AccountingAccountView;
  fromDate: string;
  toDate: string;
  generatedAt: string;
  dataSource: AccountingDataSource;
  openingBalance: string;
  openingSide: BalanceSide;
  totalDebit: string;
  totalCredit: string;
  closingBalance: string;
  closingSide: BalanceSide;
  items: GeneralLedgerMovementView[];
  pageInfo: CursorPageResponse<GeneralLedgerMovementView>["pageInfo"];
}

export type DreSectionCode =
  | "GROSS_REVENUE"
  | "REVENUE_DEDUCTIONS"
  | "NET_REVENUE"
  | "COGS"
  | "GROSS_PROFIT"
  | "OPERATING_EXPENSES"
  | "OPERATING_INCOME"
  | "FINANCIAL_REVENUE"
  | "FINANCIAL_EXPENSE"
  | "FINANCIAL_RESULT"
  | "EBT"
  | "INCOME_TAX"
  | "NET_INCOME";

export interface DreAccountBreakdownView {
  accountId: string;
  accountCode: string;
  accountName: string;
  amount: string;
  journalEntryIds: string[];
}

export interface DreSectionView {
  code: DreSectionCode;
  label: string;
  kind: "GROUP" | "SUBTOTAL" | "TOTAL";
  sign: "+" | "-" | "=";
  amount: string;
  accounts: DreAccountBreakdownView[];
  journalEntryIds: string[];
}

export interface DreReportView {
  companyId: string;
  branchId: string | null;
  fromDate: string;
  toDate: string;
  generatedAt: string;
  dataSource: AccountingDataSource;
  grossRevenue: string;
  revenueDeductions: string;
  netRevenue: string;
  cogs: string;
  grossProfit: string;
  operatingExpenses: string;
  operatingIncome: string;
  financialRevenue: string;
  financialExpense: string;
  financialResult: string;
  ebt: string;
  incomeTax: string;
  netIncome: string;
  netMarginPercent: string | null;
  sections: DreSectionView[];
}

export type AccountingAccountPage = CursorPageResponse<AccountingAccountView>;
export type JournalEntryPage = CursorPageResponse<JournalEntrySummaryView>;
