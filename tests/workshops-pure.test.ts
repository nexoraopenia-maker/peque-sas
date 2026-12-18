import { describe, expect, it } from "vitest";
import { addDays, addMinutes, ageFit, ageMonths, ageRangeLabel, isDate, isTime, planSessions, seatsLeft, validateProgress, validateSlot, validateWorkshop, weekdayOf } from "@/lib/workshops/pure";

const base = { name: "Arte con témperas", category: "PINTURA", minAgeYears: "3", maxAgeYears: "6", capacity: "8", durationMinutes: "60", price: "120", dropInPrice: "25", description: "", objectives: "", materials: "", responsibleName: "", responsibleUserId: "" };

describe("taller", () => {
  it("un taller válido: edades en meses, precios en céntimos y visita suelta opcional", () => {
    const r = validateWorkshop(base);
    expect(r.ok && r.data).toMatchObject({ name: "Arte con témperas", category: "PINTURA", minAgeMonths: 36, maxAgeMonths: 72, capacity: 8, durationMinutes: 60, priceCents: 12000, dropInPriceCents: 2500 });
    const free = validateWorkshop({ ...base, price: "0", dropInPrice: "", minAgeYears: "1.5", maxAgeYears: "" });
    expect(free.ok && free.data).toMatchObject({ priceCents: 0, dropInPriceCents: null, minAgeMonths: 18, maxAgeMonths: null });
  });
  it("rechaza lo inválido con un mensaje claro", () => {
    for (const bad of [{ name: "" }, { category: "X" }, { minAgeYears: "7", maxAgeYears: "3" }, { minAgeYears: "abc" }, { minAgeYears: "19" }, { capacity: "0" }, { capacity: "501" }, { durationMinutes: "4" }, { durationMinutes: "601" }, { price: "12.345" }, { price: "-5" }, { dropInPrice: "x" }])
      expect(validateWorkshop({ ...base, ...bad }).ok, JSON.stringify(bad)).toBe(false);
  });
  it("edad recomendada: dentro, por debajo y por encima; sin dato o sin rango no avisa", () => {
    expect(ageFit(40, 36, 72)).toBe("OK"); expect(ageFit(30, 36, 72)).toBe("BELOW"); expect(ageFit(80, 36, 72)).toBe("ABOVE"); expect(ageFit(null, 36, 72)).toBe("OK"); expect(ageFit(10, null, null)).toBe("OK"); expect(ageFit(100, 36, null)).toBe("OK");
    expect(ageRangeLabel(36, 72)).toBe("3 a 6 años"); expect(ageRangeLabel(18, null)).toBe("1.5 a más años"); expect(ageRangeLabel(null, null)).toBe("Todas las edades");
    expect(ageMonths(new Date("2022-06-15T12:00:00Z"), new Date("2026-12-17T12:00:00Z"))).toBe(54); expect(ageMonths(new Date("2022-12-20T12:00:00Z"), new Date("2026-12-17T12:00:00Z"))).toBe(47);
  });
});

describe("horarios y sesiones", () => {
  it("fechas y horas válidas", () => {
    expect(isDate("2026-02-29")).toBe(false); expect(isDate("2028-02-29")).toBe(true); expect(isDate("2026-13-01")).toBe(false); expect(isDate("hoy")).toBe(false);
    expect(isTime("16:30")).toBe(true); expect(isTime("24:00")).toBe(false); expect(isTime("9:00")).toBe(false); expect(isTime("12:60")).toBe(false);
    expect(addMinutes("16:30", 60)).toBe("17:30"); expect(addMinutes("23:30", 60)).toBeNull(); expect(addMinutes("23:00", 59)).toBe("23:59");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02"); expect(weekdayOf("2026-12-17")).toBe(4);
  });
  it("el horario semanal se valida", () => {
    expect(validateSlot(2, "16:00")).toEqual({ ok: true, weekday: 2, startTime: "16:00" }); expect(validateSlot(7, "16:00").ok).toBe(false); expect(validateSlot(1, "25:00").ok).toBe(false); expect(validateSlot("x", "16:00").ok).toBe(false);
  });
  it("planifica las próximas semanas: cada horario cae en su día, ordenado, y no pasa de la medianoche", () => {
    const s = planSessions([{ weekday: 2, startTime: "16:00" }, { weekday: 4, startTime: "10:00" }], "2026-12-17", 2, 60);   // jueves 17/12 (4) y martes (2)
    expect(s.map((x) => `${x.date} ${x.startTime}-${x.endTime}`)).toEqual(["2026-12-17 10:00-11:00", "2026-12-22 16:00-17:00", "2026-12-24 10:00-11:00", "2026-12-29 16:00-17:00"]);
    expect(planSessions([{ weekday: 4, startTime: "23:30" }], "2026-12-17", 4, 60)).toEqual([]);
    expect(planSessions([], "2026-12-17", 4, 60)).toEqual([]);
    expect(planSessions([{ weekday: 4, startTime: "10:00" }], "2026-12-17", 100, 30).length).toBe(26);                 // tope de 26 semanas
  });
  it("cupos libres nunca negativos", () => { expect(seatsLeft(10, 6, 2)).toBe(2); expect(seatsLeft(10, 10, 3)).toBe(0); });
});

describe("progreso", () => {
  it("nota de 3 a 1000 caracteres y calificación opcional de 1 a 5", () => {
    expect(validateProgress({ rating: "", note: "  Mejoró  el trazo " })).toEqual({ ok: true, rating: null, note: "Mejoró el trazo" });
    expect(validateProgress({ rating: "5", note: "Excelente" })).toMatchObject({ ok: true, rating: 5 });
    for (const bad of [{ rating: "0", note: "ok bien" }, { rating: "6", note: "ok bien" }, { rating: "2.5", note: "ok bien" }, { rating: "", note: "ab" }, { rating: "", note: "x".repeat(1001) }]) expect(validateProgress(bad).ok).toBe(false);
  });
});
