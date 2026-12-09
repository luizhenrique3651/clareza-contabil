import { z } from "zod";
import {
  isNonNegativeMoney,
  parseMoneyToUnits,
  toCanonicalMoneyString,
} from "@/shared/utils/money";

export const createAccountingAccountSchema = z
  .object({
    parentId: z.string().trim().optional().default(""),
    code: z
      .string()
      .trim()
      .regex(
        /^[A-Z0-9][A-Z0-9._-]{0,59}$/,
        "Código deve iniciar com A-Z/0-9 e conter até 60 caracteres (A-Z, 0-9, ., _, -).",
      ),
    name: z
      .string()
      .trim()
      .min(2, "O nome da conta deve ter entre 2 e 180 caracteres.")
      .max(180),
    accountType: z.enum(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "COST", "EXPENSE"]),
    normalSide: z.enum(["DEBIT", "CREDIT"]),
    dreGroup: z
      .enum([
        "GROSS_REVENUE",
        "REVENUE_DEDUCTIONS",
        "COGS",
        "OPERATING_EXPENSES",
        "FINANCIAL_REVENUE",
        "FINANCIAL_EXPENSE",
        "INCOME_TAX",
      ])
      .or(z.literal(""))
      .optional()
      .default(""),
    isPosting: z.boolean(),
  })
  .refine(
    (data) =>
      !data.dreGroup ||
      data.accountType === "REVENUE" ||
      data.accountType === "COST" ||
      data.accountType === "EXPENSE",
    {
      message: "Grupo DRE é permitido apenas para contas de Receita, Custo ou Despesa.",
      path: ["dreGroup"],
    },
  );

const entryLineSchema = z
  .object({
    accountId: z.string().trim().min(1, "Selecione a conta contábil da linha."),
    description: z.string().trim().max(500).optional().default(""),
    debit: z
      .string()
      .trim()
      .default("0.0000")
      .refine((v) => {
        const c = toCanonicalMoneyString(v || "0");
        return c !== null && isNonNegativeMoney(c);
      }, "Débito inválido."),
    credit: z
      .string()
      .trim()
      .default("0.0000")
      .refine((v) => {
        const c = toCanonicalMoneyString(v || "0");
        return c !== null && isNonNegativeMoney(c);
      }, "Crédito inválido."),
  })
  .refine(
    (line) => {
      const d = parseMoneyToUnits(line.debit || "0") ?? 0n;
      const c = parseMoneyToUnits(line.credit || "0") ?? 0n;
      return (d > 0n && c === 0n) || (c > 0n && d === 0n);
    },
    {
      message: "Cada linha deve ter exatamente um lado positivo (débito > 0 ou crédito > 0).",
    },
  );

export const createJournalEntrySchema = z
  .object({
    entryDate: z.string().trim().min(1, "Data contábil é obrigatória."),
    description: z
      .string()
      .trim()
      .min(3, "A descrição deve ter entre 3 e 500 caracteres.")
      .max(500),
    postImmediately: z.boolean(),
    lines: z.array(entryLineSchema).min(2, "O lançamento deve possuir ao menos 2 linhas."),
  })
  .refine(
    (data) => {
      let totalDebit = 0n;
      let totalCredit = 0n;
      for (const line of data.lines) {
        totalDebit += parseMoneyToUnits(line.debit || "0") ?? 0n;
        totalCredit += parseMoneyToUnits(line.credit || "0") ?? 0n;
      }
      return totalDebit > 0n && totalDebit === totalCredit;
    },
    {
      message: "Partidas dobradas desbalanceadas: Total de Débitos deve ser igual ao Total de Créditos e maior que zero.",
      path: ["lines"],
    },
  );

export const reverseJournalEntrySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, "Informe uma justificativa entre 5 e 500 caracteres.")
    .max(500),
  reversalDate: z.string().trim().optional().default(""),
});

export const reopenAccountingPeriodSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(10, "A justificativa de reabertura deve ter ao menos 10 caracteres.")
    .max(500),
});

export const upsertPostingSettingsSchema = z
  .object({
    autoPostingEnabled: z.boolean(),
    regime: z.enum(["CASH", "ACCRUAL"]),
    payablesControlAccountId: z.string().trim().optional().default(""),
    receivablesControlAccountId: z.string().trim().optional().default(""),
    interestExpenseAccountId: z.string().trim().optional().default(""),
    interestRevenueAccountId: z.string().trim().optional().default(""),
    discountReceivedAccountId: z.string().trim().optional().default(""),
    discountGrantedAccountId: z.string().trim().optional().default(""),
  })
  .refine(
    (data) =>
      !data.autoPostingEnabled ||
      data.regime !== "ACCRUAL" ||
      (Boolean(data.payablesControlAccountId) && Boolean(data.receivablesControlAccountId)),
    {
      message:
        "Para contabilização automática em regime de Competência (ACCRUAL), informe as contas de controle de Contas a Pagar e Contas a Receber.",
      path: ["payablesControlAccountId"],
    },
  );
