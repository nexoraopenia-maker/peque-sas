import { describe, expect, it } from "vitest";
import { amountCents, extraMinutes, light, remainingMs } from "@/lib/playground/time";
import { tenantHasModule } from "@/lib/plans/modules";

const t0 = new Date("2026-01-01T10:00:00Z");
const s = { checkInAt: t0, contractedMinutes: 60, basePriceCents: 2000, extraMinuteCents: 50 };
const at = (min: number, sec = 0) => new Date(t0.getTime() + (min * 60 + sec) * 1000);

describe("semáforo", () => {
  it("verde con tiempo disponible", () => expect(light(s, at(30))).toBe("green"));
  it("amarillo cuando quedan 5 min o menos", () => {
    expect(light(s, at(54, 59))).toBe("green");
    expect(light(s, at(55))).toBe("yellow");
    expect(light(s, at(59, 59))).toBe("yellow");
  });
  it("rojo al agotarse el tiempo", () => {
    expect(light(s, at(60))).toBe("red");
    expect(light(s, at(90))).toBe("red");
  });
});

describe("excedentes e importe", () => {
  it("sin excedente dentro del tiempo", () => {
    expect(extraMinutes(s, at(60))).toBe(0);
    expect(amountCents(s, at(45))).toBe(2000);
  });
  it("cada minuto iniciado se cobra", () => {
    expect(extraMinutes(s, at(60, 1))).toBe(1);
    expect(extraMinutes(s, at(70))).toBe(10);
    expect(amountCents(s, at(70))).toBe(2500);
  });
  it("un reloj adelantado no produce tiempo negativo", () => {
    expect(remainingMs(s, new Date(t0.getTime() - 5000))).toBe(3_600_000);
  });
});

describe("módulos contratados", () => {
  it("valida el JSON de módulos", () => {
    expect(tenantHasModule(["PLAYGROUND"], "PLAYGROUND")).toBe(true);
    expect(tenantHasModule(["PLAYGROUND"], "DAYCARE")).toBe(false);
    expect(tenantHasModule("PLAYGROUND", "PLAYGROUND")).toBe(false);
    expect(tenantHasModule(null, "PLAYGROUND")).toBe(false);
    expect(tenantHasModule(["HACK"], "PLAYGROUND")).toBe(false);
  });
});

import { DEFAULT_TIME_RULES, parseTimeRules, sessionState, stateAt, stateTimeline } from "@/lib/playground/time";

describe("Fase 7: ventana de aviso configurable", () => {
  it("el semáforo respeta la ventana (10 min) y por defecto sigue siendo de 5", () => {
    expect(light(s, at(49, 59), 10)).toBe("green");
    expect(light(s, at(50), 10)).toBe("yellow");
    expect(light(s, at(55))).toBe("yellow");
    expect(light(s, at(54, 59))).toBe("green");
  });
});

describe("Fase 7: margen de gracia", () => {
  it("dentro del margen no se cobra; pasado el margen se cobra SOLO lo que lo supera, sin saltos", () => {
    expect(extraMinutes(s, at(60, 1), 5)).toBe(0);
    expect(extraMinutes(s, at(65), 5)).toBe(0);              // 5 min pasados: justo en el margen
    expect(extraMinutes(s, at(65, 1), 5)).toBe(1);           // un segundo más: empieza el primer minuto cobrable
    expect(extraMinutes(s, at(70), 5)).toBe(5);
    expect(amountCents(s, at(70), 5)).toBe(2000 + 5 * 50);
  });
  it("con gracia 0 es exactamente el comportamiento de siempre", () => {
    for (const m of [0, 1, 7, 60]) expect(extraMinutes(s, at(60, m), 0)).toBe(extraMinutes(s, at(60, m)));
    expect(extraMinutes(s, at(60, 1))).toBe(1);
  });
  it("nunca devuelve minutos negativos", () => {
    expect(extraMinutes(s, at(10), 30)).toBe(0);
    expect(extraMinutes(s, at(61), 60)).toBe(0);
  });
});

describe("Fase 7: estados de la sesión", () => {
  const rules = { warningMinutes: 10, graceMinutes: 5 };
  it("activo → por vencer → tiempo agotado (en margen) → excedido", () => {
    expect(sessionState(s, at(30), rules)).toBe("ACTIVE");
    expect(sessionState(s, at(49, 59), rules)).toBe("ACTIVE");
    expect(sessionState(s, at(50), rules)).toBe("DUE_SOON");
    expect(sessionState(s, at(59, 59), rules)).toBe("DUE_SOON");
    expect(sessionState(s, at(60), rules)).toBe("TIME_UP");
    expect(sessionState(s, at(65), rules)).toBe("TIME_UP");
    expect(sessionState(s, at(65, 1), rules)).toBe("EXCEEDED");
  });
  it("sin gracia, agotado dura solo el instante exacto y luego ya es excedido", () => {
    expect(sessionState(s, at(60), DEFAULT_TIME_RULES)).toBe("TIME_UP");
    expect(sessionState(s, at(60, 1), DEFAULT_TIME_RULES)).toBe("EXCEEDED");
  });
  it("la línea de tiempo que usa la pantalla da EXACTAMENTE el mismo estado que el cálculo del servidor", () => {
    for (const rules2 of [DEFAULT_TIME_RULES, rules, { warningMinutes: 1, graceMinutes: 60 }, { warningMinutes: 60, graceMinutes: 0 }]) {
      const tl = stateTimeline(s, rules2);
      for (let sec = -30; sec <= 200 * 60; sec += 7) {
        const now = at(0, sec + 1800);
        expect(stateAt(tl, now.getTime()), `${JSON.stringify(rules2)} @${sec}s`).toBe(sessionState(s, now, rules2));
      }
    }
  });
});

describe("Fase 7: validación de los ajustes", () => {
  it("acepta enteros dentro de rango y rechaza lo demás", () => {
    expect(parseTimeRules({ warningMinutes: "10", graceMinutes: "0" })).toEqual({ ok: true, rules: { warningMinutes: 10, graceMinutes: 0 } });
    expect(parseTimeRules({ warningMinutes: 60, graceMinutes: 60 }).ok).toBe(true);
    for (const bad of [{ warningMinutes: 0, graceMinutes: 0 }, { warningMinutes: 61, graceMinutes: 0 }, { warningMinutes: 5, graceMinutes: -1 }, { warningMinutes: 5, graceMinutes: 61 }, { warningMinutes: 2.5, graceMinutes: 0 }, { warningMinutes: "abc", graceMinutes: 0 }, { warningMinutes: null, graceMinutes: 0 }]) {
      expect(parseTimeRules(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});
