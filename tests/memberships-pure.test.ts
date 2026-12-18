import { describe, expect, it } from "vitest";
import { addDays, bestFrequencyRule, daysBetween, endDate, membershipState, parseWeekdays, pickMembership, planCoverage, planDiscount, usableToday, usedUp, validatePlan, validateReward, validateRule, weekdayAllowed, weekdayOf, weekdaysLabel } from "@/lib/memberships/pure";

const base = { name: "Mensual", kind: "MONTHLY", price: "180", durationDays: "30", visitsIncluded: "", hoursIncluded: "", minutesPerVisit: "", productCredit: "", discountPercent: "10", maxChildren: "1", weekdays: "", benefits: "", restrictions: "" };

describe("planes", () => {
  it("un plan mensual válido: precio en céntimos, 30 días, sin límite de visitas", () => {
    const r = validatePlan(base);
    expect(r.ok && r.data).toMatchObject({ name: "Mensual", priceCents: 18000, durationDays: 30, visitsIncluded: null, minutesIncluded: null, discountPercent: 10, maxChildren: 1, weekdays: null, renewable: true });
  });
  it("un paquete de 5 horas y 10 visitas con crédito de cafetería", () => {
    const r = validatePlan({ ...base, name: "  Paquete   5 h ", kind: "COMBO", durationDays: "", hoursIncluded: "5", visitsIncluded: "10", productCredit: "20.50", discountPercent: "0", minutesPerVisit: "120", shareable: true });
    expect(r.ok && r.data).toMatchObject({ name: "Paquete 5 h", minutesIncluded: 300, visitsIncluded: 10, productCreditCents: 2050, minutesPerVisit: 120, durationDays: null, shareable: true });
    const half = validatePlan({ ...base, hoursIncluded: "1.5" });
    expect(half.ok && half.data.minutesIncluded).toBe(90);
  });
  it("rechaza lo inválido con un mensaje claro", () => {
    for (const bad of [{ name: "" }, { kind: "X" }, { price: "12.345" }, { price: "-1" }, { durationDays: "0" }, { visitsIncluded: "0" }, { visitsIncluded: "1.5" }, { hoursIncluded: "0" }, { hoursIncluded: "abc" }, { discountPercent: "101" }, { maxChildren: "0" }, { maxChildren: "21" }, { weekdays: "9" }, { productCredit: "0" }])
      expect(validatePlan({ ...base, ...bad }).ok, JSON.stringify(bad)).toBe(false);
    expect(validatePlan({ ...base, durationDays: "", discountPercent: "0" })).toMatchObject({ ok: false, error: expect.stringContaining("no da nada") });
  });
  it("días de la semana: ordena, quita repetidos y vacío o los 7 = todos", () => {
    expect(parseWeekdays("3,1,1,2")).toEqual({ ok: true, value: "1,2,3" }); expect(parseWeekdays("")).toEqual({ ok: true, value: null }); expect(parseWeekdays(["0", "1", "2", "3", "4", "5", "6"])).toEqual({ ok: true, value: null });
    expect(parseWeekdays("7").ok).toBe(false); expect(parseWeekdays("a").ok).toBe(false);
    expect(weekdaysLabel("1,2")).toBe("Lun, Mar"); expect(weekdaysLabel(null)).toBe("Todos los días");
  });
});

describe("fechas y estados", () => {
  it("el último día de vigencia cuenta el primero y las fechas no dependen de la zona", () => {
    expect(endDate("2026-01-01", 30)).toBe("2026-01-30"); expect(endDate("2026-01-31", 1)).toBe("2026-01-31"); expect(endDate("2026-01-01", null)).toBeNull();
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02"); expect(daysBetween("2026-12-17", "2026-12-24")).toBe(7);
    expect(weekdayOf("2026-12-17")).toBe(4); expect(weekdayAllowed("1,2,3", "2026-12-17")).toBe(false); expect(weekdayAllowed("4", "2026-12-17")).toBe(true); expect(weekdayAllowed(null, "2026-12-17")).toBe(true);
  });
  const m = (o: Partial<Parameters<typeof membershipState>[0]> = {}) => ({ status: "ACTIVE", startsOn: "2026-12-01", endsOn: "2026-12-31", visitsLeft: null, minutesLeft: null, creditLeftCents: null, weekdays: null, ...o });
  it("activa, por vencer, vencida, agotada, no iniciada, pendiente y cancelada", () => {
    const today = "2026-12-17";
    expect(membershipState(m(), today)).toBe("ACTIVE"); expect(membershipState(m({ endsOn: "2026-12-24" }), today)).toBe("EXPIRING"); expect(membershipState(m({ endsOn: "2026-12-25" }), today)).toBe("ACTIVE");
    expect(membershipState(m({ endsOn: "2026-12-16" }), today)).toBe("EXPIRED"); expect(membershipState(m({ visitsLeft: 0 }), today)).toBe("USED_UP"); expect(membershipState(m({ minutesLeft: 0 }), today)).toBe("USED_UP");
    expect(membershipState(m({ startsOn: "2026-12-20" }), today)).toBe("NOT_STARTED"); expect(membershipState(m({ status: "PENDING" }), today)).toBe("PENDING"); expect(membershipState(m({ status: "CANCELLED" }), today)).toBe("CANCELLED");
    expect(membershipState(m({ endsOn: null }), today)).toBe("ACTIVE");
    expect(usedUp({ visitsLeft: null, minutesLeft: null })).toBe(false);
  });
  it("solo se usa si está vigente y el día de la semana está permitido", () => {
    expect(usableToday(m(), "2026-12-17")).toBe(true); expect(usableToday(m({ weekdays: "1,2" }), "2026-12-17")).toBe(false);
    expect(usableToday(m({ status: "PENDING" }), "2026-12-17")).toBe(false); expect(usableToday(m({ visitsLeft: 0 }), "2026-12-17")).toBe(false); expect(usableToday(m({ startsOn: "2026-12-20" }), "2026-12-17")).toBe(false);
  });
});

describe("cobertura de una visita", () => {
  const i = { contractedMinutes: 60, basePriceCents: 2000, visitsLeft: null as number | null, minutesLeft: null as number | null, minutesPerVisit: null as number | null };
  it("pase ilimitado: cubre todo el bloque y no consume nada", () => { expect(planCoverage(i)).toEqual({ coveredMinutes: 60, baseCoveredCents: 2000, visitsUsed: 0, minutesUsed: 0 }); });
  it("paquete de visitas: cubre el bloque y consume UNA visita; sin visitas no cubre", () => {
    expect(planCoverage({ ...i, visitsLeft: 3 })).toMatchObject({ coveredMinutes: 60, visitsUsed: 1, minutesUsed: 0 });
    expect(planCoverage({ ...i, visitsLeft: 0 })).toMatchObject({ coveredMinutes: 0, baseCoveredCents: 0, visitsUsed: 0 });
  });
  it("bolsa de horas: cubre hasta lo que quede y descuenta minutos; tope por visita", () => {
    expect(planCoverage({ ...i, minutesLeft: 45 })).toEqual({ coveredMinutes: 45, baseCoveredCents: 1500, visitsUsed: 0, minutesUsed: 45 });
    expect(planCoverage({ ...i, minutesLeft: 300, minutesPerVisit: 30 })).toEqual({ coveredMinutes: 30, baseCoveredCents: 1000, visitsUsed: 0, minutesUsed: 30 });
    expect(planCoverage({ ...i, minutesLeft: 0 })).toMatchObject({ coveredMinutes: 0 });
    expect(planCoverage({ ...i, minutesPerVisit: 90 })).toMatchObject({ coveredMinutes: 60 });                       // el tope no cubre más que lo contratado
    expect(planCoverage({ ...i, contractedMinutes: 0 })).toMatchObject({ coveredMinutes: 0 });
  });
  it("visitas y horas a la vez: consume ambas", () => { expect(planCoverage({ ...i, visitsLeft: 2, minutesLeft: 100 })).toEqual({ coveredMinutes: 60, baseCoveredCents: 2000, visitsUsed: 1, minutesUsed: 60 }); });
  it("el importe cubierto de un bloque parcial se reparte sin perder céntimos", () => { const c = planCoverage({ contractedMinutes: 45, basePriceCents: 1000, visitsLeft: null, minutesLeft: 20, minutesPerVisit: null }); expect(c.baseCoveredCents).toBe(Math.round(1000 * 20 / 45)); });
});

describe("descuento y crédito", () => {
  it("el porcentaje se aplica a lo que aún se debe de tiempo y productos; el crédito solo a productos y sin pasar de su saldo", () => {
    expect(planDiscount({ discountPercent: 10, creditLeftCents: null, timeDueCents: 1000, productsCents: 500 })).toEqual({ discountCents: 150, creditUsedCents: 0 });
    expect(planDiscount({ discountPercent: 0, creditLeftCents: 2000, timeDueCents: 1000, productsCents: 700 })).toEqual({ discountCents: 0, creditUsedCents: 700 });
    expect(planDiscount({ discountPercent: 0, creditLeftCents: 300, timeDueCents: 1000, productsCents: 700 })).toEqual({ discountCents: 0, creditUsedCents: 300 });
    expect(planDiscount({ discountPercent: 50, creditLeftCents: 9999, timeDueCents: 0, productsCents: 800 })).toEqual({ discountCents: 400, creditUsedCents: 400 });          // crédito sobre lo que queda tras el descuento
  });
  it("nunca da un total negativo", () => {
    for (const [p, c, t, pr] of [[100, 500, 0, 0], [100, 500, 1000, 300], [37, 20, 333, 777], [0, 0, 0, 0]] as const) {
      const d = planDiscount({ discountPercent: p, creditLeftCents: c, timeDueCents: t, productsCents: pr });
      expect(t + pr - d.discountCents - d.creditUsedCents).toBeGreaterThanOrEqual(0);
    }
    expect(planDiscount({ discountPercent: 10, creditLeftCents: null, timeDueCents: -5, productsCents: -5 })).toEqual({ discountCents: 0, creditUsedCents: 0 });
  });
});

describe("frecuencia y prioridad", () => {
  const rules = [{ id: "a", name: "5 en 30", visitsRequired: 5, windowDays: 30, discountPercent: 5 }, { id: "b", name: "10 en 30", visitsRequired: 10, windowDays: 30, discountPercent: 15 }, { id: "c", name: "3 en 7", visitsRequired: 3, windowDays: 7, discountPercent: 8 }];
  it("gana la regla cumplida de mayor descuento; sin cumplir ninguna, nada", () => {
    expect(bestFrequencyRule(rules, (w) => (w === 30 ? 6 : 0))?.id).toBe("a"); expect(bestFrequencyRule(rules, (w) => (w === 30 ? 12 : 4))?.id).toBe("b"); expect(bestFrequencyRule(rules, (w) => (w === 7 ? 3 : 0))?.id).toBe("c");
    expect(bestFrequencyRule(rules, () => 1)).toBeNull(); expect(bestFrequencyRule([], () => 99)).toBeNull();
  });
  it("entre varias membresías se usa la que vence antes, luego la de menor saldo", () => {
    const mk = (id: string, endsOn: string | null, visitsLeft: number | null, day: number) => ({ id, status: "ACTIVE", startsOn: "2026-01-01", endsOn, visitsLeft, minutesLeft: null, creditLeftCents: null, weekdays: null, createdAt: new Date(2026, 0, day) });
    expect(pickMembership([mk("x", "2026-12-31", 5, 1), mk("y", "2026-12-20", 9, 2), mk("z", null, 1, 3)])?.id).toBe("y");
    expect(pickMembership([mk("x", "2026-12-31", 5, 1), mk("y", "2026-12-31", 2, 2)])?.id).toBe("y");
    expect(pickMembership([mk("x", "2026-12-31", 5, 2), mk("y", "2026-12-31", 5, 1)])?.id).toBe("y");
    expect(pickMembership([])).toBeNull();
  });
});

describe("recompensas y reglas", () => {
  it("valida cada tipo de recompensa", () => {
    expect(validateReward({ name: "15 min gratis", description: "", pointsCost: "100", kind: "MINUTES", value: "15", validDays: "" })).toMatchObject({ ok: true, kind: "MINUTES", value: 15, pointsCost: 100, validDays: 30 });
    expect(validateReward({ name: "Cupón 5", description: "x", pointsCost: "50", kind: "COUPON_FIXED", value: "5.50", validDays: "10" })).toMatchObject({ ok: true, value: 550, validDays: 10 });
    expect(validateReward({ name: "10 %", description: "", pointsCost: "80", kind: "COUPON_PERCENT", value: "10", validDays: "30" })).toMatchObject({ ok: true, value: 10 });
    for (const bad of [{ name: "" }, { pointsCost: "0" }, { kind: "OTRO" }, { kind: "COUPON_PERCENT", value: "101" }, { kind: "MINUTES", value: "1441" }, { kind: "COUPON_FIXED", value: "abc" }, { validDays: "400" }])
      expect(validateReward({ name: "R", description: "", pointsCost: "10", kind: "MINUTES", value: "5", validDays: "30", ...bad }).ok, JSON.stringify(bad)).toBe(false);
  });
  it("valida las reglas por frecuencia", () => {
    expect(validateRule({ name: " 5 visitas ", visitsRequired: "5", windowDays: "30", discountPercent: "10" })).toEqual({ ok: true, name: "5 visitas", visitsRequired: 5, windowDays: 30, discountPercent: 10 });
    for (const bad of [{ visitsRequired: "0" }, { windowDays: "366" }, { discountPercent: "0" }, { discountPercent: "101" }, { name: "" }]) expect(validateRule({ name: "R", visitsRequired: "5", windowDays: "30", discountPercent: "10", ...bad }).ok).toBe(false);
  });
});
