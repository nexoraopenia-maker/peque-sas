import { describe, expect, it } from "vitest";
import { DEFAULT_OVERAGE_RULE, customDuration, describeOverage, overageCharge, overageUnits, parseOverageRule, type OverageRule } from "@/lib/playground/overage";
import { extraMinutes } from "@/lib/playground/time";

const MIN = 60_000;
const block = (over: Partial<OverageRule> = {}): OverageRule => ({ mode: "PER_BLOCK", blockMinutes: 15, blockPriceCents: 500, rounding: "UP", ...over });

describe("tiempo adicional: la regla por defecto equivale al cálculo de siempre", () => {
  it("coincide con extraMinutes para cualquier exceso y gracia (por minuto iniciado)", () => {
    const base = { checkInAt: new Date(0), contractedMinutes: 60 };
    for (const grace of [0, 1, 5, 10]) for (let ms = -5 * MIN; ms <= 40 * MIN; ms += 7_500) {
      const now = new Date(60 * MIN + ms);
      expect(overageUnits(Math.max(0, ms), grace)).toBe(extraMinutes(base, now, grace));
    }
  });
});

describe("minutos con redondeo", () => {
  const r = (rounding: OverageRule["rounding"]): OverageRule => ({ ...DEFAULT_OVERAGE_RULE, rounding });
  it("hacia arriba cobra el minuto iniciado; hacia abajo solo el completo; al más cercano desde la mitad", () => {
    expect(overageUnits(90_000, 0, r("UP"))).toBe(2);
    expect(overageUnits(90_000, 0, r("DOWN"))).toBe(1);
    expect(overageUnits(89_999, 0, r("NEAREST"))).toBe(1);
    expect(overageUnits(90_000, 0, r("NEAREST"))).toBe(2);
    expect(overageUnits(30_000, 0, r("DOWN"))).toBe(0);
  });
  it("la gracia se descuenta primero y sin saltos", () => {
    expect(overageUnits(4 * MIN, 5)).toBe(0);
    expect(overageUnits(5 * MIN, 5)).toBe(0);
    expect(overageUnits(5 * MIN + 1, 5)).toBe(1);
    expect(overageUnits(6 * MIN, 5)).toBe(1);
  });
});

describe("tiempo adicional por bloque", () => {
  it("cobra bloques completos o iniciados según el redondeo, después de la gracia", () => {
    expect(overageUnits(1, 0, block())).toBe(1);
    expect(overageUnits(15 * MIN, 0, block())).toBe(1);
    expect(overageUnits(15 * MIN + 1, 0, block())).toBe(2);
    expect(overageUnits(14 * MIN, 0, block({ rounding: "DOWN" }))).toBe(0);
    expect(overageUnits(22 * MIN, 0, block({ rounding: "NEAREST" }))).toBe(1);     // 1,47 bloques
    expect(overageUnits(23 * MIN, 0, block({ rounding: "NEAREST" }))).toBe(2);     // 1,53 bloques
    expect(overageUnits(20 * MIN, 5, block())).toBe(1);                              // 15 min netos = 1 bloque
    expect(overageUnits(21 * MIN, 5, block())).toBe(2);
  });
  it("el precio del bloque es el fijado o, si no, los minutos del bloque a la tarifa por minuto", () => {
    expect(overageCharge(2, block(), 100)).toMatchObject({ units: 2, minutes: 30, unitCents: 500, totalCents: 1000, description: "Bloques de 15 min excedidos" });
    expect(overageCharge(2, block({ blockPriceCents: null }), 100)).toMatchObject({ unitCents: 1500, totalCents: 3000 });
  });
  it("por minuto usa la tarifa del plan", () => {
    expect(overageCharge(7, DEFAULT_OVERAGE_RULE, 100)).toMatchObject({ units: 7, minutes: 7, unitCents: 100, totalCents: 700, description: "Minutos excedidos" });
  });
});

describe("condiciones comunicables y validación", () => {
  it("describe tolerancia y precio en lenguaje claro", () => {
    expect(describeOverage(DEFAULT_OVERAGE_RULE, 100, 5)).toEqual(["Tolerancia: 5 min sin costo después del tiempo contratado.", "Tiempo adicional: S/ 1.00 por minuto (se cobra todo lo iniciado)."]);
    expect(describeOverage(block(), 100, 0)[1]).toBe("Tiempo adicional: S/ 5.00 por bloque de 15 min (se cobra todo lo iniciado).");
    expect(describeOverage(DEFAULT_OVERAGE_RULE, 0, 0)).toContain("Tiempo adicional sin costo.");
  });
  it("valida el formulario", () => {
    expect(parseOverageRule({ mode: "PER_BLOCK", blockMinutes: "15", blockPriceCents: "5,50", rounding: "UP" })).toEqual({ ok: true, rule: { mode: "PER_BLOCK", blockMinutes: 15, blockPriceCents: 550, rounding: "UP" } });
    expect(parseOverageRule({ mode: "PER_MINUTE", blockMinutes: "15", blockPriceCents: "9", rounding: "DOWN" })).toEqual({ ok: true, rule: { mode: "PER_MINUTE", blockMinutes: 15, blockPriceCents: null, rounding: "DOWN" } });
    for (const bad of [{ mode: "X" }, { rounding: "X" }, { blockMinutes: "0" }, { blockMinutes: "241" }, { blockMinutes: "1.5" }, { mode: "PER_BLOCK", blockPriceCents: "-1" }, { mode: "PER_BLOCK", blockPriceCents: "abc" }]) {
      expect(parseOverageRule({ mode: "PER_BLOCK", blockMinutes: "15", blockPriceCents: "", rounding: "UP", ...bad }).ok).toBe(false);
    }
  });
});

describe("tiempo personalizado", () => {
  const hora = { minutes: 60, priceCents: 2000 };
  it("sin valor usa la tarifa tal cual; con valor, precio proporcional redondeado al céntimo", () => {
    expect(customDuration(hora, "")).toEqual({ ok: true, minutes: 60, priceCents: 2000 });
    expect(customDuration(hora, "45")).toEqual({ ok: true, minutes: 45, priceCents: 1500 });
    expect(customDuration(hora, "100")).toEqual({ ok: true, minutes: 100, priceCents: 3333 });
    expect(customDuration({ minutes: 30, priceCents: 1000 }, "5")).toEqual({ ok: true, minutes: 5, priceCents: 167 });
  });
  it("rechaza lo que no es entero o sale de 5 a 480 minutos", () => {
    for (const bad of ["4", "481", "0", "-5", "12.5", "abc"]) expect(customDuration(hora, bad).ok).toBe(false);
  });
});
