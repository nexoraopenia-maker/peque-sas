import { describe, expect, it } from "vitest";
import { fold, foldSql, isSearchable, likeEscape, nextBracelet, pickDefaultRate, searchTokens } from "@/lib/search/pure";
import { MAX_CONTRACTED_MINUTES, applyExtension, baseRateDescription, validateExtension } from "@/lib/playground/extend-pure";
import { settleTime } from "@/lib/billing/money";
import { extraMinutes } from "@/lib/playground/time";

describe("búsqueda: normalización", () => {
  it("pliega tildes, ñ, ü y mayúsculas", () => {
    expect(fold("SEBASTIÁN Núñez Güell")).toBe("sebastian nunez guell");
    expect(fold("Ñandú")).toBe("nandu");
  });
  it("divide en palabras, recorta y limita a 4 palabras de 40 caracteres", () => {
    expect(searchTokens("  Mateo   RAMOS ")).toEqual(["mateo", "ramos"]);
    expect(searchTokens("a b c d e f")).toHaveLength(4);
    expect(searchTokens("x".repeat(100))[0]).toHaveLength(40);
    expect(searchTokens("")).toEqual([]);
  });
  it("una sola letra no basta; dos sí", () => {
    expect(isSearchable("a")).toBe(false); expect(isSearchable(" a ")).toBe(false); expect(isSearchable("ab")).toBe(true); expect(isSearchable("9 9")).toBe(true);
  });
  it("escapa los comodines de LIKE", () => { expect(likeEscape("50%_a\\b")).toBe("50\\%\\_a\\\\b"); });
  it("la expresión SQL pliega las mismas letras que fold()", () => {
    const e = foldSql('c."fullName"');
    expect(e.startsWith("lower(")).toBe(true);
    for (const ch of "áéíóúüñÁÉÍÓÚÜÑ") expect(e).toContain(`'${ch}'`);
  });
});

describe("pulsera y tarifa sugeridas", () => {
  it("la siguiente pulsera libre es el menor entero libre; ignora códigos no numéricos", () => {
    expect(nextBracelet([])).toBe("1");
    expect(nextBracelet(["1", "2", "4"])).toBe("3");
    expect(nextBracelet(["B-01", "A7", "1"])).toBe("2");
    expect(nextBracelet([" 1 ", "2"])).toBe("3");
  });
  it("tarifa por defecto: la última del menor si sigue activa; si no, la más corta", () => {
    const rates = [{ id: "a", minutes: 120 }, { id: "b", minutes: 30 }, { id: "c", minutes: 60 }];
    expect(pickDefaultRate(rates, "c")).toBe("c");
    expect(pickDefaultRate(rates, "inactiva")).toBe("b");
    expect(pickDefaultRate(rates, null)).toBe("b");
    expect(pickDefaultRate([], "x")).toBeNull();
  });
});

describe("extender tiempo: recálculo del cobro", () => {
  const session = { contractedMinutes: 30, basePriceCents: 1000 };
  const at = (min: number) => ({ checkInAt: new Date(0), contractedMinutes: 0 as number, now: new Date(min * 60_000) });
  it("suma minutos y precio", () => {
    expect(applyExtension(session, { minutes: 30, priceCents: 1000 })).toEqual({ contractedMinutes: 60, basePriceCents: 2000 });
  });
  it("sin ampliar: a los 45 min hay 15 min excedidos (0,40 c/u) → S/ 16,00; ampliando 30 min por S/ 10 → ya no hay exceso → S/ 20,00", () => {
    const before = settleTime({ contractedMinutes: 30, extraMinutes: extraMinutes({ checkInAt: new Date(0), contractedMinutes: 30 }, at(45).now), basePriceCents: 1000, extraMinuteCents: 40, prepaidBalance: 0 });
    expect(before.timeDueCents).toBe(1000 + 15 * 40);
    const ext = applyExtension(session, { minutes: 30, priceCents: 1000 });
    const after = settleTime({ contractedMinutes: ext.contractedMinutes, extraMinutes: extraMinutes({ checkInAt: new Date(0), contractedMinutes: ext.contractedMinutes }, at(45).now), basePriceCents: ext.basePriceCents, extraMinuteCents: 40, prepaidBalance: 0 });
    expect(after.timeDueCents).toBe(2000);
  });
  it("tras ampliar, el exceso se cuenta desde el nuevo tiempo contratado (a los 70 min: 10 de exceso)", () => {
    const ext = applyExtension(session, { minutes: 30, priceCents: 1000 });
    const x = extraMinutes({ checkInAt: new Date(0), contractedMinutes: ext.contractedMinutes }, new Date(70 * 60_000));
    expect(x).toBe(10);
    expect(settleTime({ contractedMinutes: 60, extraMinutes: x, basePriceCents: 2000, extraMinuteCents: 40, prepaidBalance: 0 }).timeDueCents).toBe(2000 + 400);
  });
  it("con cuponera: los minutos ampliados también se descuentan del saldo, proporcional al precio acumulado", () => {
    const r = settleTime({ contractedMinutes: 60, extraMinutes: 0, basePriceCents: 2000, extraMinuteCents: 40, prepaidBalance: 30 });
    expect(r.prepaidMinutesUsed).toBe(30); expect(r.prepaidCreditCents).toBe(1000); expect(r.timeDueCents).toBe(1000);
  });
  it("valida la ampliación y el tope de horas", () => {
    expect(validateExtension(session, { minutes: 30, priceCents: 0 })).toBeNull();
    expect(validateExtension(session, { minutes: 0, priceCents: 100 })).toMatch(/no es válida/);
    expect(validateExtension(session, { minutes: 5, priceCents: -1 })).toMatch(/no es válida/);
    expect(validateExtension({ contractedMinutes: MAX_CONTRACTED_MINUTES - 10, basePriceCents: 0 }, { minutes: 30, priceCents: 0 })).toMatch(/12 horas/);
  });
  it("descripción del comprobante", () => {
    expect(baseRateDescription(30, 0)).toBe("Tarifa 30 min");
    expect(baseRateDescription(60, 30)).toBe("Tarifa 60 min (incluye +30 min ampliados)");
  });
});
