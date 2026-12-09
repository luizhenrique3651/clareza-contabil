import { z } from "zod";
import { isNonNegativeMoney, toCanonicalMoneyString } from "@/shared/utils/money";

export const MAX_STATEMENT_BYTES = 1_048_576; // 1 MiB

export const createBankAccountSchema = z.object({
  bankCode: z
    .string()
    .trim()
    .min(1, "Código do banco é obrigatório.")
    .max(20, "Código do banco deve ter no máximo 20 caracteres."),
  bankName: z
    .string()
    .trim()
    .min(2, "Nome do banco deve ter entre 2 e 160 caracteres.")
    .max(160),
  agencyNumber: z.string().trim().max(20).optional().default(""),
  accountNumber: z
    .string()
    .trim()
    .min(1, "Número da conta é obrigatório.")
    .max(40, "Número da conta deve ter no máximo 40 caracteres."),
  accountType: z.enum(["CHECKING", "SAVINGS", "PAYMENT"]),
  initialBalance: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((val) => {
      if (!val) return true;
      const canonical = toCanonicalMoneyString(val);
      return canonical !== null && isNonNegativeMoney(canonical);
    }, "Saldo inicial deve ser um decimal maior ou igual a zero (até 4 casas)."),
});

export const createStatementImportSchema = z.object({
  bankAccountId: z.string().trim().min(1, "Selecione uma conta bancária."),
  format: z.enum(["OFX", "CSV"]),
  fileName: z.string().trim().min(1, "Nome do arquivo é obrigatório.").max(255),
  content: z
    .string()
    .refine((val) => val.trim().length > 0, "O arquivo de extrato está vazio.")
    .refine(
      (val) => new Blob([val]).size <= MAX_STATEMENT_BYTES,
      "O arquivo excede o limite máximo de 1 MiB.",
    ),
});

export const undoReconciliationSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, "Informe uma justificativa entre 5 e 240 caracteres.")
    .max(240, "A justificativa deve ter no máximo 240 caracteres."),
});
