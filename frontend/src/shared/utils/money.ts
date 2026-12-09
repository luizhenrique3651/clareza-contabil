const CANONICAL_MONEY_PATTERN = /^([+-]?)(\d{1,15})(?:[.,](\d{1,4}))?$/;

/**
 * Converte uma string decimal monetária (escala até 4 casas) em unidades inteiras de 10^-4 via BigInt.
 * Nunca utiliza aritmética de ponto flutuante (float/double).
 */
export function parseMoneyToUnits(rawValue: string | null | undefined): bigint | null {
  if (rawValue === null || rawValue === undefined) return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  const match = CANONICAL_MONEY_PATTERN.exec(trimmed);
  if (!match) return null;

  const negative = match[1] === "-";
  const integerPart = BigInt(match[2]);
  const fractionPart = BigInt((match[3] ?? "").padEnd(4, "0"));
  const magnitude = integerPart * 10_000n + fractionPart;
  return negative && magnitude !== 0n ? -magnitude : magnitude;
}

/**
 * Normaliza entrada do usuário (aceitando vírgula ou ponto decimal, sem separador de milhar)
 * para string decimal canônica compatível com Money.java (ponto decimal, escala 4).
 * Retorna null se o formato for inválido.
 */
export function toCanonicalMoneyString(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  const match = CANONICAL_MONEY_PATTERN.exec(trimmed);
  if (!match) return null;

  const sign = match[1] === "-" ? "-" : "";
  const integerPart = match[2].replace(/^0+(?=\d)/, "");
  const fractionPart = (match[3] ?? "").padEnd(4, "0");
  if (integerPart === "0" && fractionPart === "0000") {
    return "0.0000";
  }
  return `${sign}${integerPart}.${fractionPart}`;
}

export function isPositiveMoney(rawValue: string | null | undefined): boolean {
  const units = parseMoneyToUnits(rawValue);
  return units !== null && units > 0n;
}

export function isNonNegativeMoney(rawValue: string | null | undefined): boolean {
  const units = parseMoneyToUnits(rawValue);
  return units !== null && units >= 0n;
}

export function compareMoney(a: string, b: string): number {
  const unitsA = parseMoneyToUnits(a);
  const unitsB = parseMoneyToUnits(b);
  if (unitsA === null || unitsB === null) {
    throw new Error("Valor monetário inválido para comparação.");
  }
  if (unitsA < unitsB) return -1;
  if (unitsA > unitsB) return 1;
  return 0;
}

/**
 * Formata valor monetário canônico (escala 4) para exibição pt-BR sem uso de float/double.
 * Preserva 4 casas decimais quando houver sub-centavos (absUnits % 100n !== 0n).
 */
export function formatMoneyPtBr(rawValue: string | null | undefined, currencyCode = "BRL"): string {
  const units = parseMoneyToUnits(rawValue);
  if (units === null) {
    return `${currencyCode === "BRL" ? "R$" : currencyCode} ${rawValue ?? "0,00"}`;
  }

  const negative = units < 0n;
  const absUnits = negative ? -units : units;
  const symbol = currencyCode === "BRL" ? "R$" : currencyCode;

  if (absUnits % 100n !== 0n) {
    const integerDigits = String(absUnits / 10_000n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    const fractionDigits = String(absUnits % 10_000n).padStart(4, "0");
    return `${negative ? "-" : ""}${symbol} ${integerDigits},${fractionDigits}`;
  }

  const cents = absUnits / 100n;
  const integerDigits = String(cents / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const fractionDigits = String(cents % 100n).padStart(2, "0");

  return `${negative ? "-" : ""}${symbol} ${integerDigits},${fractionDigits}`;
}
