import { describe, expect, it } from "vitest";
import { DELETE_CONFIRMATION, isDeleteConfirmed, isRetiredEmail, parseNewPassword, retiredEmail, workerEditSchema } from "@/lib/workers/pure";
import { parseTimeRules, sessionState, stateTimeline } from "@/lib/playground/time";

describe("V2-20 · trabajadores (lógica pura)", () => {
  it("correo de baja: único por usuario, reconocible y con dominio reservado", () => {
    const a = retiredEmail("clxABC123"), b = retiredEmail("clxABC124");
    expect(a).not.toBe(b);
    expect(isRetiredEmail(a)).toBe(true);
    expect(isRetiredEmail("ana@gmail.com")).toBe(false);
    expect(isRetiredEmail("X@BAJA.INVALID")).toBe(true);
  });
  it("no se puede asignar un correo del dominio de bajas", () => {
    expect(workerEditSchema.safeParse({ id: "u1", name: "Ana Díaz", email: "x@baja.invalid" }).success).toBe(false);
    const ok = workerEditSchema.safeParse({ id: "u1", name: " Ana Díaz ", email: "  ANA@Correo.COM " });
    expect(ok.success && ok.data).toMatchObject({ name: "Ana Díaz", email: "ana@correo.com" });
    expect(workerEditSchema.safeParse({ id: "u1", name: "A", email: "ana@correo.com" }).success).toBe(false);
  });
  it("contraseña: vacía = generar; mínimo 10", () => {
    expect(parseNewPassword("")).toEqual({ ok: true, password: null });
    expect(parseNewPassword("   ")).toEqual({ ok: true, password: null });
    expect(parseNewPassword("corta").ok).toBe(false);
    expect(parseNewPassword("Una-clave-larga-1")).toEqual({ ok: true, password: "Una-clave-larga-1" });
    expect(parseNewPassword("x".repeat(101)).ok).toBe(false);
  });
  it("la confirmación de borrado exige la palabra exacta", () => {
    expect(isDeleteConfirmed(DELETE_CONFIRMATION)).toBe(true);
    expect(isDeleteConfirmed("  eliminar ")).toBe(true);
    expect(isDeleteConfirmed("borrar")).toBe(false);
    expect(isDeleteConfirmed(null)).toBe(false);
  });
});

describe("V2-20 · tolerancia y aviso configurables (sin cifras fijas)", () => {
  const s = { checkInAt: new Date("2026-12-19T15:00:00Z"), contractedMinutes: 60 };
  const at = (min: number) => new Date(s.checkInAt.getTime() + min * 60_000);
  it.each([0, 5, 10, 15])("con tolerancia %i min el estado excedido empieza justo después", (g) => {
    const rules = { warningMinutes: 5, graceMinutes: g };
    expect(sessionState(s, at(60 + g), rules)).toBe(g === 0 ? "TIME_UP" : "TIME_UP");
    expect(sessionState(s, at(60 + g + 1), rules)).toBe("EXCEEDED");
    expect(stateTimeline(s, rules).billedFrom - stateTimeline(s, rules).dueAt).toBe(g * 60_000);
  });
  it.each([3, 5, 10, 15])("con aviso previo de %i min «Por vencer» empieza a esa hora", (w) => {
    const rules = { warningMinutes: w, graceMinutes: 0 };
    expect(sessionState(s, at(60 - w - 1), rules)).toBe("ACTIVE");
    expect(sessionState(s, at(60 - w), rules)).toBe("DUE_SOON");
  });
  it("valida rangos", () => {
    expect(parseTimeRules({ warningMinutes: 10, graceMinutes: 0 }).ok).toBe(true);
    expect(parseTimeRules({ warningMinutes: 0, graceMinutes: 5 }).ok).toBe(false);
    expect(parseTimeRules({ warningMinutes: 5, graceMinutes: -1 }).ok).toBe(false);
    expect(parseTimeRules({ warningMinutes: 5, graceMinutes: 61 }).ok).toBe(false);
  });
});
