import { z } from "zod";
import {
  isNonNegativeMoney,
  isPositiveMoney,
  parseMoneyToUnits,
  toCanonicalMoneyString,
} from "@/shared/utils/money";

const moneyPositiveField = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} é obrigatório.`)
    .refine((val) => {
      const canonical = toCanonicalMoneyString(val);
      return canonical !== null && isPositiveMoney(canonical);
    }, `${label} deve ser um decimal positivo com até 4 casas (sem separador de milhar).`);

const moneyOptionalNonNegativeField = (label: string) =>
  z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((val) => {
      if (!val) return true;
      const canonical = toCanonicalMoneyString(val);
      return canonical !== null && isNonNegativeMoney(canonical);
    }, `${label} deve ser um decimal maior ou igual a zero (até 4 casas).`);

export const createFinancialRecordSchema = z
  .object({
    recordType: z.enum(["PAYABLE", "RECEIVABLE"]),
    partyId: z.string().trim().min(1, "Selecione um participante."),
    categoryId: z.string().trim().min(1, "Selecione uma categoria financeira."),
    costCenterId: z.string().trim().optional().default(""),
    description: z
      .string()
      .trim()
      .min(3, "A descrição deve ter no mínimo 3 caracteres.")
      .max(500, "A descrição deve ter no máximo 500 caracteres."),
    documentNumber: z
      .string()
      .trim()
      .max(80, "O número do documento deve ter no máximo 80 caracteres.")
      .optional()
      .default(""),
    issueDate: z.string().trim().min(1, "Data de emissão é obrigatória."),
    competenceDate: z.string().trim().optional().default(""),
    dueDate: z.string().trim().min(1, "Data de vencimento é obrigatória."),
    principalAmount: moneyPositiveField("Valor principal"),
    discountAmount: moneyOptionalNonNegativeField("Desconto"),
    interestAmount: moneyOptionalNonNegativeField("Juros"),
    fineAmount: moneyOptionalNonNegativeField("Multa"),
  })
  .refine((data) => !data.issueDate || !data.dueDate || data.dueDate >= data.issueDate, {
    message: "A data de vencimento não pode ser anterior à data de emissão.",
    path: ["dueDate"],
  })
  .refine(
    (data) => {
      const p = parseMoneyToUnits(data.principalAmount) ?? 0n;
      const d = data.discountAmount ? (parseMoneyToUnits(data.discountAmount) ?? 0n) : 0n;
      const i = data.interestAmount ? (parseMoneyToUnits(data.interestAmount) ?? 0n) : 0n;
      const f = data.fineAmount ? (parseMoneyToUnits(data.fineAmount) ?? 0n) : 0n;
      return p - d + i + f > 0n;
    },
    {
      message: "O valor líquido do título após descontos deve ser maior que zero.",
      path: ["discountAmount"],
    },
  );

export const createSettlementSchema = z
  .object({
    settlementDate: z.string().trim().min(1, "A data da baixa é obrigatória."),
    amount: moneyPositiveField("Valor da baixa"),
    paymentMethod: z.enum(["PIX", "BOLETO", "TED", "BANK_DEBIT", "CASH", "CARD", "OTHER"]),
    financialAccountId: z.string().trim().optional().default(""),
    bankReference: z.string().trim().max(120).optional().default(""),
    notes: z.string().trim().max(500).optional().default(""),
    interestAmount: moneyOptionalNonNegativeField("Juros"),
    fineAmount: moneyOptionalNonNegativeField("Multa"),
    discountAmount: moneyOptionalNonNegativeField("Desconto"),
  })
  .refine(
    (data) => {
      const a = parseMoneyToUnits(data.amount) ?? 0n;
      const i = data.interestAmount ? (parseMoneyToUnits(data.interestAmount) ?? 0n) : 0n;
      const f = data.fineAmount ? (parseMoneyToUnits(data.fineAmount) ?? 0n) : 0n;
      const d = data.discountAmount ? (parseMoneyToUnits(data.discountAmount) ?? 0n) : 0n;
      return a + i + f - d >= 0n;
    },
    {
      message: "O desconto não pode tornar o movimento de caixa negativo.",
      path: ["discountAmount"],
    },
  );

export const reverseSettlementSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(4, "Informe uma justificativa entre 4 e 500 caracteres.")
    .max(500, "A justificativa deve ter no máximo 500 caracteres."),
});

export const cancelFinancialRecordSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, "Informe uma justificativa entre 5 e 240 caracteres.")
    .max(240, "A justificativa deve ter no máximo 240 caracteres."),
});

export const createPartySchema = z.object({
  legalName: z
    .string()
    .trim()
    .min(2, "Razão social / nome deve ter entre 2 e 180 caracteres.")
    .max(180),
  tradeName: z.string().trim().max(180).optional().default(""),
  documentNumber: z
    .string()
    .trim()
    .refine((v) => {
      const digits = v.replace(/\D/g, "");
      return digits.length === 11 || digits.length === 14;
    }, "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos)."),
  partyRole: z.enum(["CUSTOMER", "SUPPLIER", "BOTH", "OTHER"]),
  email: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => !v || (v.includes("@") && v.length <= 180), "E-mail inválido."),
});

export const createCategorySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{2,40}$/, "Código deve ter 2 a 40 caracteres (A-Z, 0-9, ., _, -)."),
  name: z
    .string()
    .trim()
    .min(2, "Nome da categoria deve ter entre 2 e 160 caracteres.")
    .max(160),
  kind: z.enum(["REVENUE", "EXPENSE", "PAYABLE", "RECEIVABLE", "BOTH"]),
  accountingAccountId: z.string().trim().optional().default(""),
});

export const createCostCenterSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{2,40}$/, "Código deve ter 2 a 40 caracteres (A-Z, 0-9, ., _, -)."),
  name: z
    .string()
    .trim()
    .min(2, "Nome do centro de custo deve ter entre 2 e 160 caracteres.")
    .max(160),
});

export const createFinancialAccountSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{2,40}$/, "Código deve ter 2 a 40 caracteres (A-Z, 0-9, ., _, -)."),
  name: z
    .string()
    .trim()
    .min(2, "Nome da conta deve ter entre 2 e 160 caracteres.")
    .max(160),
  type: z.enum(["CASH", "CHECKING", "SAVINGS", "PAYMENT", "OTHER"]),
  accountingAccountId: z.string().trim().optional().default(""),
});
