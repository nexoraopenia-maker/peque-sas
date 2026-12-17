import { describe, expect, it } from "vitest";
import { DEFAULT_CAPACITY_SETTINGS, ageMonths, effectiveCapacity, evaluateAdmission, isOpen, limaWeekday, occupancyView, parseCapacitySettings, parseHours, parseRule, parseZone, type CapacitySettings, type RuleLike, type ZoneLike } from "@/lib/playground/capacity-pure";

const zone: ZoneLike = { id: "z1", name: "Zona bebés", capacity: 5, minAgeMonths: 6, maxAgeMonths: 36 };
const rule = (o: Partial<RuleLike> = {}): RuleLike => ({ zoneId: null, weekdayMask: 0b1111111, startMinute: 600, endMinute: 900, capacity: 20, isActive: true, ...o });
const S = (o: Partial<CapacitySettings> = {}): CapacitySettings => ({ ...DEFAULT_CAPACITY_SETTINGS, ...o });

describe("hora de Lima", () => {
  it("el día de la semana va de lunes (0) a domingo (6) en hora de Lima", () => {
    expect(limaWeekday(new Date("2026-12-14T15:00:00Z"))).toBe(0);   // lunes 10:00 en Lima
    expect(limaWeekday(new Date("2026-12-14T03:00:00Z"))).toBe(6);   // domingo 22:00 en Lima
    expect(limaWeekday(new Date("2026-12-20T20:00:00Z"))).toBe(6);
  });
});

describe("capacidad vigente por horario", () => {
  it("sin reglas o fuera de ellas rige la base; dentro rige la regla; con varias, la menor", () => {
    const at = { weekday: 5, minute: 720 };
    expect(effectiveCapacity(50, [], null, at)).toBe(50);
    expect(effectiveCapacity(50, [rule()], null, at)).toBe(20);
    expect(effectiveCapacity(50, [rule(), rule({ capacity: 12 })], null, at)).toBe(12);
    expect(effectiveCapacity(50, [rule()], null, { weekday: 5, minute: 900 })).toBe(50);    // el fin del tramo no cuenta
    expect(effectiveCapacity(50, [rule({ weekdayMask: 0b0000001 })], null, at)).toBe(50);    // solo lunes
    expect(effectiveCapacity(50, [rule({ isActive: false })], null, at)).toBe(50);
  });
  it("las reglas de una zona no afectan al aforo general ni a otras zonas", () => {
    const at = { weekday: 0, minute: 700 };
    expect(effectiveCapacity(50, [rule({ zoneId: "z1", capacity: 3 })], null, at)).toBe(50);
    expect(effectiveCapacity(5, [rule({ zoneId: "z1", capacity: 3 })], "z1", at)).toBe(3);
    expect(effectiveCapacity(5, [rule({ zoneId: "z1", capacity: 3 })], "z2", at)).toBe(5);
  });
});

describe("horario de atención", () => {
  const hours = parseHours(JSON.stringify({ 0: [["09:00", "13:00"], ["15:00", "21:00"]], 5: [["10:00", "22:00"]] }));
  it("sin horario siempre está abierto; con horario respeta tramos y días sin tramos (cerrado)", () => {
    expect(isOpen(null, { weekday: 3, minute: 0 })).toBe(true);
    expect(isOpen(hours, { weekday: 0, minute: 9 * 60 })).toBe(true);
    expect(isOpen(hours, { weekday: 0, minute: 14 * 60 })).toBe(false);
    expect(isOpen(hours, { weekday: 0, minute: 21 * 60 })).toBe(false);
    expect(isOpen(hours, { weekday: 1, minute: 12 * 60 })).toBe(false);
    expect(isOpen(hours, { weekday: 5, minute: 21 * 60 + 59 })).toBe(true);
  });
  it("ignora JSON dañado o tramos inválidos", () => {
    expect(parseHours("{no")).toBeNull();
    expect(parseHours(null)).toBeNull();
    expect(parseHours(JSON.stringify({ 0: [["25:00", "26:00"], ["10:00", "09:00"], ["09:00", "10:00"]] }))!["0"]).toEqual([["09:00", "10:00"]]);
  });
});

describe("edad", () => {
  it("calcula meses cumplidos", () => {
    expect(ageMonths(new Date("2024-06-15T00:00:00Z"), new Date("2026-12-10T00:00:00Z"))).toBe(29);
    expect(ageMonths(new Date("2024-06-15T00:00:00Z"), new Date("2026-12-15T00:00:00Z"))).toBe(30);
    expect(ageMonths(null, new Date())).toBeNull();
  });
});

describe("decisión de ingreso", () => {
  const base = { general: { occupancy: 10, capacity: 50 }, zone: null, ageMonths: 24, open: true };
  it("sin problemas no hay nada que decidir", () => {
    expect(evaluateAdmission({ settings: S(), ...base })).toEqual({ blocking: [], warnings: [] });
  });
  it("aforo lleno: estricto bloquea, solo advertir avisa", () => {
    const full = { ...base, general: { occupancy: 50, capacity: 50 } };
    expect(evaluateAdmission({ settings: S(), ...full }).blocking.map((x) => x.kind)).toEqual(["GENERAL_FULL"]);
    const w = evaluateAdmission({ settings: S({ mode: "WARN" }), ...full });
    expect(w.blocking).toEqual([]); expect(w.warnings.map((x) => x.kind)).toEqual(["GENERAL_FULL"]);
  });
  it("zona llena y aforo general se evalúan por separado", () => {
    const r = evaluateAdmission({ settings: S(), ...base, zone: { zone, occupancy: 5, capacity: 5 } });
    expect(r.blocking.map((x) => x.kind)).toEqual(["ZONE_FULL"]);
    expect(r.blocking[0]).toMatchObject({ occupancy: 5, capacity: 5, zoneId: "z1" });
  });
  it("edad fuera de rango: por defecto solo avisa; estricta bloquea; apagada no dice nada; sin fecha de nacimiento no se puede juzgar", () => {
    const z = { zone, occupancy: 0, capacity: 5 };
    expect(evaluateAdmission({ settings: S(), ...base, zone: z, ageMonths: 48 })).toMatchObject({ blocking: [], warnings: [{ kind: "AGE" }] });
    expect(evaluateAdmission({ settings: S({ ageMode: "STRICT" }), ...base, zone: z, ageMonths: 4 }).blocking.map((x) => x.kind)).toEqual(["AGE"]);
    expect(evaluateAdmission({ settings: S({ ageMode: "OFF" }), ...base, zone: z, ageMonths: 48 })).toEqual({ blocking: [], warnings: [] });
    expect(evaluateAdmission({ settings: S({ ageMode: "STRICT" }), ...base, zone: z, ageMonths: null })).toEqual({ blocking: [], warnings: [] });
  });
  it("fuera de horario sigue el modo del aforo", () => {
    expect(evaluateAdmission({ settings: S(), ...base, open: false }).blocking.map((x) => x.kind)).toEqual(["OUTSIDE_HOURS"]);
    expect(evaluateAdmission({ settings: S({ mode: "WARN" }), ...base, open: false }).warnings.map((x) => x.kind)).toEqual(["OUTSIDE_HOURS"]);
  });
});

describe("vista de ocupación", () => {
  it("ejemplo del prompt: 42 de 50 → 8 disponibles, 84 %", () => {
    expect(occupancyView(42, 50)).toEqual({ present: 42, capacity: 50, available: 8, over: 0, percent: 84, level: "OK" });
  });
  it("niveles: alto desde el umbral, lleno al llegar al máximo, y el exceso se informa", () => {
    expect(occupancyView(45, 50).level).toBe("HIGH");
    expect(occupancyView(45, 50, 95).level).toBe("OK");
    expect(occupancyView(50, 50)).toMatchObject({ level: "FULL", available: 0, percent: 100 });
    expect(occupancyView(53, 50)).toMatchObject({ level: "FULL", available: 0, over: 3, percent: 106 });
    expect(occupancyView(0, 0)).toMatchObject({ percent: 0, level: "OK" });
  });
});

describe("validaciones de formularios", () => {
  it("ajustes", () => {
    expect(parseCapacitySettings({ mode: "WARN", ageMode: "OFF", alertPercent: "80" })).toEqual({ ok: true, settings: { mode: "WARN", ageMode: "OFF", alertPercent: 80 } });
    for (const bad of [{ mode: "X" }, { ageMode: "X" }, { alertPercent: "0" }, { alertPercent: "101" }, { alertPercent: "9.5" }]) expect(parseCapacitySettings({ mode: "STRICT", ageMode: "WARN", alertPercent: 90, ...bad }).ok).toBe(false);
  });
  it("zonas", () => {
    expect(parseZone({ name: " Trampolín ", kind: "ACTIVITY", capacity: "8", minAgeMonths: "", maxAgeMonths: "120" })).toEqual({ ok: true, zone: { name: "Trampolín", kind: "ACTIVITY", capacity: 8, minAgeMonths: null, maxAgeMonths: 120 } });
    for (const bad of [{ name: "" }, { name: "x".repeat(61) }, { kind: "OTRO" }, { capacity: "-1" }, { capacity: "1001" }, { minAgeMonths: "50", maxAgeMonths: "10" }, { minAgeMonths: "abc" }]) expect(parseZone({ name: "Z", kind: "AREA", capacity: "5", minAgeMonths: "", maxAgeMonths: "", ...bad }).ok).toBe(false);
  });
  it("reglas de horario", () => {
    expect(parseRule({ label: "Fin de semana", zoneId: "", days: ["5", "6"], start: "10:00", end: "24:00", capacity: "60" })).toEqual({ ok: true, rule: { label: "Fin de semana", zoneId: null, weekdayMask: 0b1100000, startMinute: 600, endMinute: 1440, capacity: 60 } });
    for (const bad of [{ label: "" }, { days: [] }, { start: "12:00", end: "11:00" }, { start: "xx" }, { capacity: "-3" }]) expect(parseRule({ label: "R", zoneId: "", days: ["0"], start: "09:00", end: "12:00", capacity: "10", ...bad }).ok).toBe(false);
  });
});
