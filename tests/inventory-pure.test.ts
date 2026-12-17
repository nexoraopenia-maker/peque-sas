import { describe, expect, it } from "vitest";
import { costCents, formatMilliAsSoles, margin, parsePriceCents, parseSolesToMilli, recipeCostMilli, weightedAverageCost } from "@/lib/inventory/pricing";
import { canMake, effectiveAvailability, isSellable, parseAvailability } from "@/lib/inventory/availability";
import { requirements, shortages, validateRecipe } from "@/lib/inventory/recipe-pure";
import { parseManualMovement } from "@/lib/inventory/movements-pure";

describe("costos con precisión de milésimas de céntimo", () => {
  it("convierte soles a milésimas y de vuelta", () => {
    expect(parseSolesToMilli("0,0200")).toBe(2000);
    expect(parseSolesToMilli("1")).toBe(100000);
    expect(parseSolesToMilli("0.00005")).toBe(5);
    expect(parseSolesToMilli("")).toBeNull();
    for (const bad of ["abc", "-1", "1.234567", "99999999"]) expect(() => parseSolesToMilli(bad)).toThrow();
    expect(formatMilliAsSoles(2000)).toBe("0.02");
    expect(formatMilliAsSoles(2500)).toBe("0.025");
    expect(formatMilliAsSoles(100000)).toBe("1.00");
  });
  it("el costo de una receta se suma en milésimas y se redondea una sola vez al céntimo", () => {
    // waffle: 1 base (S/ 0,80), 60 g de masa a S/ 0,0050/g y 20 g de topping a S/ 0,0300/g
    const r = recipeCostMilli([{ ingredientId: "a", quantity: 1, unitCostMilli: 80000 }, { ingredientId: "b", quantity: 60, unitCostMilli: 500 }, { ingredientId: "c", quantity: 20, unitCostMilli: 3000 }]);
    expect(r).toEqual({ milli: 80000 + 30000 + 60000, complete: true });
    expect(costCents(r.milli, 1)).toBe(170);
    expect(recipeCostMilli([{ ingredientId: "a", quantity: 2, unitCostMilli: null }, { ingredientId: "b", quantity: 1, unitCostMilli: 1000 }])).toEqual({ milli: 1000, complete: false });
  });
  it("margen sobre el precio", () => {
    expect(margin(1200, 170)).toEqual({ marginCents: 1030, marginPercent: 85.8 });
    expect(margin(0, 50)).toEqual({ marginCents: -50, marginPercent: null });
    expect(margin(1000, null)).toBeNull();
  });
  it("costo promedio ponderado", () => {
    expect(weightedAverageCost(0, 1000, 10, 2000)).toBe(2000);
    expect(weightedAverageCost(10, null, 10, 2000)).toBe(2000);
    expect(weightedAverageCost(10, 1000, 30, 2000)).toBe(1750);
  });
  it("precio en soles a céntimos", () => {
    expect(parsePriceCents("12,5")).toBe(1250);
    expect(parsePriceCents("0.99")).toBe(99);
    for (const bad of ["", "-1", "1.999", "abc", "999999999"]) expect(() => parsePriceCents(bad)).toThrow();
  });
});

describe("disponibilidad", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  const base = { manual: "AVAILABLE" as const, until: null, now, stockMode: "OWN" as const, stock: 5, makeable: null };
  it("disponible por defecto; agotado automático sin stock o sin insumos", () => {
    expect(effectiveAvailability(base)).toEqual({ state: "AVAILABLE", auto: false, reason: null });
    expect(effectiveAvailability({ ...base, stock: 0 })).toMatchObject({ state: "SOLD_OUT", auto: true });
    expect(effectiveAvailability({ ...base, stockMode: "RECIPE", makeable: 0 })).toMatchObject({ state: "SOLD_OUT", auto: true });
    expect(effectiveAvailability({ ...base, stockMode: "RECIPE", makeable: 3 }).state).toBe("AVAILABLE");
    expect(effectiveAvailability({ ...base, stockMode: "RECIPE", makeable: null }).state).toBe("AVAILABLE");
    expect(effectiveAvailability({ ...base, stock: 0, tracksStock: false }).state).toBe("AVAILABLE");
  });
  it("estados manuales y su vencimiento temporal", () => {
    expect(effectiveAvailability({ ...base, manual: "HIDDEN" }).state).toBe("HIDDEN");
    expect(effectiveAvailability({ ...base, manual: "SOLD_OUT", until: new Date("2026-12-18T00:00:00Z") }).state).toBe("SOLD_OUT");
    expect(effectiveAvailability({ ...base, manual: "SOLD_OUT", until: new Date("2026-12-17T11:00:00Z") }).state).toBe("AVAILABLE");   // venció
    expect(effectiveAvailability({ ...base, manual: "COMING_SOON", until: new Date("2026-12-20T00:00:00Z") })).toMatchObject({ state: "COMING_SOON" });
    expect(isSellable(effectiveAvailability({ ...base, manual: "COMING_SOON" }))).toBe(false);
    expect(isSellable(effectiveAvailability(base))).toBe(true);
  });
  it("cuántas unidades se pueden preparar", () => {
    const s = new Map([["a", 10], ["b", 100]]);
    expect(canMake([{ ingredientId: "a", quantity: 1 }, { ingredientId: "b", quantity: 30 }], s)).toBe(3);
    expect(canMake([{ ingredientId: "a", quantity: 1 }, { ingredientId: "x", quantity: 1 }], s)).toBe(0);
    expect(canMake([], s)).toBeNull();
  });
  it("valida el formulario (fecha de Lima a medianoche, solo para estados temporales)", () => {
    expect(parseAvailability({ availability: "SOLD_OUT", until: "2026-12-20" })).toEqual({ ok: true, availability: "SOLD_OUT", until: new Date("2026-12-20T05:00:00.000Z") });
    expect(parseAvailability({ availability: "AVAILABLE", until: "2026-12-20" })).toEqual({ ok: true, availability: "AVAILABLE", until: null });
    expect(parseAvailability({ availability: "X", until: "" }).ok).toBe(false);
    expect(parseAvailability({ availability: "HIDDEN", until: "mañana" }).ok).toBe(false);
  });
});

describe("recetas", () => {
  it("requerimientos y faltantes", () => {
    const req = requirements([{ ingredientId: "a", quantity: 1 }, { ingredientId: "b", quantity: 20 }], 3);
    expect(req).toEqual([{ ingredientId: "a", quantity: 3 }, { ingredientId: "b", quantity: 60 }]);
    expect(shortages(req, new Map([["a", 3], ["b", 50]]))).toEqual([{ ingredientId: "b", missing: 10 }]);
    expect(shortages(req, new Map([["a", 3], ["b", 60]]))).toEqual([]);
  });
  it("validación de la receta", () => {
    const ok = [{ ingredientId: "a", quantity: 1 }];
    expect(validateRecipe("p", ok, new Set())).toBeNull();
    expect(validateRecipe("p", [], new Set())).toMatch(/al menos un ingrediente/);
    expect(validateRecipe("a", ok, new Set())).toMatch(/de sí mismo/);
    expect(validateRecipe("p", [...ok, ...ok], new Set())).toMatch(/repetirse/);
    expect(validateRecipe("p", [{ ingredientId: "a", quantity: 0 }], new Set())).toMatch(/enteros/);
    expect(validateRecipe("p", [{ ingredientId: "a", quantity: 1.5 }], new Set())).toMatch(/enteros/);
    expect(validateRecipe("p", ok, new Set(["a"]))).toMatch(/no se anidan/);
  });
});

describe("movimientos manuales", () => {
  it("mapea el tipo al libro y exige motivo en mermas y ajustes", () => {
    expect(parseManualMovement({ kind: "ENTRY", quantity: "10", reason: "" })).toEqual({ ok: true, kind: "ENTRY", type: "IN", quantity: 10, reason: null });
    expect(parseManualMovement({ kind: "WASTE", quantity: "2", reason: "Se cayó" })).toMatchObject({ ok: true, type: "OUT", reason: "Se cayó" });
    expect(parseManualMovement({ kind: "WASTE", quantity: "2", reason: "" })).toMatchObject({ ok: false });
    expect(parseManualMovement({ kind: "ADJUSTMENT", quantity: "0", reason: "Conteo físico" })).toMatchObject({ ok: true, type: "ADJUST", quantity: 0 });
    expect(parseManualMovement({ kind: "ADJUSTMENT", quantity: "5", reason: "" })).toMatchObject({ ok: false });
    expect(parseManualMovement({ kind: "RETURN", quantity: "1", reason: "" })).toMatchObject({ ok: true, type: "IN" });
    for (const bad of [{ kind: "SALE" }, { kind: "ENTRY", quantity: "0" }, { kind: "ENTRY", quantity: "-1" }, { kind: "ENTRY", quantity: "1.5" }]) expect(parseManualMovement({ ...{ kind: "ENTRY", quantity: "1", reason: "" }, ...bad }).ok).toBe(false);
  });
});
