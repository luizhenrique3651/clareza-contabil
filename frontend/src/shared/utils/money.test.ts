import { describe, expect, it } from "vitest";
import {
  compareMoney,
  formatMoneyPtBr,
  isNonNegativeMoney,
  isPositiveMoney,
  parseMoneyToUnits,
  toCanonicalMoneyString,
} from "./money";

describe("money utils (BigInt escala 4)", () => {
  it("formata valores canônicos em pt-BR sem perda de precisão", () => {
    expect(formatMoneyPtBr("1234.5600")).toBe("R$ 1.234,56");
    expect(formatMoneyPtBr("1234.5678")).toBe("R$ 1.234,5678");
    expect(formatMoneyPtBr("0.0000")).toBe("R$ 0,00");
    expect(formatMoneyPtBr("-9876543.2100")).toBe("-R$ 9.876.543,21");
    expect(formatMoneyPtBr("999999999999999.9900")).toBe("R$ 999.999.999.999.999,99");
  });

  it("normaliza entradas decimais com vírgula ou ponto para escala 4", () => {
    expect(toCanonicalMoneyString("1500,5")).toBe("1500.5000");
    expect(toCanonicalMoneyString("00042.1234")).toBe("42.1234");
    expect(toCanonicalMoneyString("0.0000")).toBe("0.0000");
    expect(toCanonicalMoneyString("1.500,00")).toBeNull();
    expect(toCanonicalMoneyString("abc")).toBeNull();
  });

  it("compara e valida sinais via BigInt", () => {
    expect(parseMoneyToUnits("0.0001")).toBe(1n);
    expect(isPositiveMoney("0.0001")).toBe(true);
    expect(isPositiveMoney("0.0000")).toBe(false);
    expect(isNonNegativeMoney("0.0000")).toBe(true);
    expect(isNonNegativeMoney("-0.0001")).toBe(false);
    expect(compareMoney("100.0000", "99.9999")).toBe(1);
    expect(compareMoney("100.0000", "100.0000")).toBe(0);
  });
});
