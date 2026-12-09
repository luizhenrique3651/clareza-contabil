const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * Gera uma Idempotency-Key válida segundo o contrato do backend (^[A-Za-z0-9._:-]{8,128}$).
 */
export function createIdempotencyKey(prefix = "clz"): string {
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 24) || "clz";
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const key = `${cleanPrefix}:${randomPart}`;
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new Error("Falha ao gerar Idempotency-Key válida.");
  }
  return key;
}
