import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { chargedCents, groupForReservation, includedCents, validateExtra, validateQuantity, validateVoidReason } from "@/lib/accounts/pure";

const line = (totalCents: number, o: Partial<{ included: boolean; voidedAt: Date | null; quantity: number; unitPriceCents: number }> = {}) => ({ quantity: 1, unitPriceCents: totalCents, totalCents, included: false, voidedAt: null, ...o });

describe("cuentas: totales", () => {
  it("cobra solo los cargos vigentes que no están incluidos en el paquete", () => {
    const lines = [line(350), line(700, { quantity: 2, unitPriceCents: 350 }), line(1000, { included: true }), line(500, { voidedAt: new Date() })];
    expect(chargedCents(lines)).toBe(1050);
    expect(includedCents(lines)).toBe(1000);
    expect(chargedCents([])).toBe(0);
  });
});

describe("cuentas: validaciones", () => {
  it("cantidad: entero de 1 a 1000", () => {
    expect(validateQuantity(3)).toEqual({ ok: true, quantity: 3 });
    for (const bad of [0, -1, 1.5, 1001, "x", null, undefined]) expect(validateQuantity(bad).ok, String(bad)).toBe(false);
  });
  it("cargo libre: concepto de 3 a 160, importe entero ≥ 0 y > 0 salvo si es incluido", () => {
    expect(validateExtra("  Hora   extra ", 1500, false)).toEqual({ ok: true, description: "Hora extra", unitPriceCents: 1500 });
    expect(validateExtra("Torta", 0, true)).toEqual({ ok: true, description: "Torta", unitPriceCents: 0 });
    expect(validateExtra("Torta", 0, false).ok).toBe(false);
    expect(validateExtra("ab", 100, false).ok).toBe(false);
    expect(validateExtra("x".repeat(161), 100, false).ok).toBe(false);
    for (const bad of [-1, 1.5, 10_000_001, "abc", NaN]) expect(validateExtra("Concepto", bad, false).ok, String(bad)).toBe(false);
  });
  it("anulación: motivo de 3 a 120 caracteres", () => {
    expect(validateVoidReason(" Error de digitación ")).toEqual({ ok: true, reason: "Error de digitación" });
    expect(validateVoidReason("ab").ok).toBe(false);
    expect(validateVoidReason("x".repeat(121)).ok).toBe(false);
    expect(validateVoidReason(undefined).ok).toBe(false);
  });
});

describe("cuentas: consolidación en la reserva", () => {
  const g = (description: string, unitPriceCents: number, quantity: number) => ({ description, unitPriceCents, quantity, totalCents: unitPriceCents * quantity });
  it("agrupa cargos iguales (mismo concepto y precio) y conserva el total", () => {
    const out = groupForReservation([g("Gaseosa", 350, 2), g("Gaseosa", 350, 3), g("Gaseosa", 400, 1), g("Hora extra", 1500, 1)], 10);
    expect(out).toEqual([g("Gaseosa", 350, 5), g("Gaseosa", 400, 1), g("Hora extra", 1500, 1)]);
  });
  it("si no caben, junta el resto en una línea y NUNCA cambia el total", () => {
    const lines = Array.from({ length: 12 }, (_, i) => g(`Producto ${i}`, 100 + i, 1 + (i % 3)));
    const total = lines.reduce((n, l) => n + l.totalCents, 0);
    const out = groupForReservation(lines, 5);
    expect(out).toHaveLength(5);
    expect(out.reduce((n, l) => n + l.totalCents, 0)).toBe(total);
    expect(out[4]!.description).toMatch(/^Consumos adicionales \(\d+ ítems\)$/);
    expect(out[4]!.quantity).toBe(1);
    expect(out[4]!.unitPriceCents).toBe(out[4]!.totalCents);
  });
  it("con un solo hueco, todo va a una línea", () => {
    const out = groupForReservation([g("A", 100, 1), g("B", 200, 2)], 1);
    expect(out).toHaveLength(1);
    expect(out[0]!.totalCents).toBe(500);
  });
});

describe("migración 0025", () => {
  const sql = readFileSync("prisma/migrations/0025_time_accounts/migration.sql", "utf8");
  it("es ADITIVA: solo crea tablas, índices y disparadores nuevos; no altera ni borra nada existente", () => {
    expect(sql).not.toMatch(/ALTER TABLE|\bDROP\b|DELETE FROM|INSERT INTO|UPDATE "\w+" SET/i);
    expect(sql.match(/CREATE TABLE "(\w+)"/g)).toEqual(['CREATE TABLE "PlaygroundSettings"', 'CREATE TABLE "Account"', 'CREATE TABLE "AccountLine"']);
  });
  it("las restricciones protegen los importes y el estado", () => {
    for (const c of ["AccountLine_total_check", "AccountLine_qty_check", "AccountLine_price_check", "Account_closed_check", "Account_session_check", "Account_event_check", "PlaygroundSettings_grace_check", "PlaygroundSettings_warning_check"]) expect(sql).toContain(c);
    expect(sql).toContain('CREATE UNIQUE INDEX "Account_session_unique"');
    expect(sql).toContain('CREATE UNIQUE INDEX "Account_reservation_unique"');
  });
});
