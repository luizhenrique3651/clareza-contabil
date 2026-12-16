import { z } from "zod";

const utf8ByteLength = (value: string): number => new TextEncoder().encode(value).length;

export const passwordPolicySchema = z
  .string()
  .min(10, "A senha deve ter no mínimo 10 caracteres.")
  .refine((val) => utf8ByteLength(val) <= 72, "A senha excede o limite de 72 bytes UTF-8.")
  .refine((val) => val === val.trim(), "A senha não pode iniciar ou terminar com espaços.")
  .refine(
    (val) => /[A-Z]/.test(val) && /[a-z]/.test(val) && /\d/.test(val),
    "A senha deve conter ao menos 1 letra maiúscula, 1 minúscula e 1 dígito.",
  );

export const changeOwnPasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Informe a senha atual.").max(128),
    newPassword: passwordPolicySchema,
    confirmPassword: z.string().min(1, "Confirme a nova senha."),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "A confirmação da nova senha não confere.",
    path: ["confirmPassword"],
  })
  .refine((d) => d.newPassword !== d.currentPassword, {
    message: "A nova senha deve ser diferente da senha atual.",
    path: ["newPassword"],
  });

export const createUserSchema = z.object({
  email: z.string().trim().email("Informe um e-mail válido.").max(254),
  displayName: z.string().trim().min(1, "Nome de exibição é obrigatório.").max(160),
  password: passwordPolicySchema,
  explanationLevel: z.enum(["ESSENTIAL", "MANAGERIAL", "TECHNICAL"]).default("ESSENTIAL"),
});

export const adminResetPasswordSchema = z.object({
  newPassword: passwordPolicySchema,
});

export const createMembershipSchema = z
  .object({
    userId: z.string().trim().min(1, "Selecione um usuário."),
    roleId: z.string().trim().min(1, "Selecione um papel."),
    scope: z.enum(["TENANT", "COMPANY", "BRANCH"]),
    companyId: z.string().trim().optional().default(""),
    branchId: z.string().trim().optional().default(""),
  })
  .refine((d) => d.scope === "TENANT" || Boolean(d.companyId), {
    message: "Selecione uma empresa para vínculos de escopo COMPANY ou BRANCH.",
    path: ["companyId"],
  })
  .refine((d) => d.scope !== "BRANCH" || Boolean(d.branchId), {
    message: "Selecione uma filial para vínculos de escopo BRANCH.",
    path: ["branchId"],
  });

export const createCompanySchema = z.object({
  legalName: z.string().trim().min(1, "Razão social é obrigatória.").max(180),
  tradeName: z.string().trim().max(180).optional().default(""),
  taxId: z.string().trim().min(1, "CNPJ é obrigatório.").max(24),
  timezone: z.string().trim().min(1).max(80).default("America/Manaus"),
});

export const createBranchSchema = z.object({
  companyId: z.string().trim().min(1, "Selecione uma empresa."),
  code: z.string().trim().min(1, "Código da filial é obrigatório.").max(40),
  name: z.string().trim().min(1, "Nome da filial é obrigatório.").max(160),
  taxId: z.string().trim().max(24).optional().default(""),
});
