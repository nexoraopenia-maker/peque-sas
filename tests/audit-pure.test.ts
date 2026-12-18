import { describe, expect, it } from "vitest";
import { diffFields, MASK_SECRET, MASK_SENSITIVE } from "@/lib/audit-pure";
import { effectivePermissions, hasPermission, overrideProblem, tenantCan, ALL_PERMISSIONS } from "@/lib/rbac/permissions";

describe("auditoría: diferencias (V2-8)", () => {
  it("solo lista lo que cambió, con valor anterior y nuevo; ignora ids y fechas", () => {
    const d = diffFields({ id: "1", name: "Chicha", priceCents: 400, isActive: true, updatedAt: new Date(1) }, { id: "1", name: "Chicha", priceCents: 450, isActive: true, updatedAt: new Date(2) });
    expect(d).toEqual([{ field: "priceCents", before: "400", after: "450" }]);
    expect(diffFields({ a: 1 }, { a: 1 })).toEqual([]);
  });
  it("registro nuevo o eliminado; null y ausente son lo mismo", () => {
    expect(diffFields(null, { name: "X", note: null })).toEqual([{ field: "name", before: null, after: "X" }]);
    expect(diffFields({ name: "X" }, null)).toEqual([{ field: "name", before: "X", after: null }]);
    expect(diffFields({ a: null }, {})).toEqual([]);
  });
  it("fechas y objetos se comparan de forma estable (el orden de las llaves no cuenta)", () => {
    expect(diffFields({ d: new Date("2026-01-01T00:00:00Z"), o: { a: 1, b: 2 } }, { d: new Date("2026-01-01T00:00:00Z"), o: { b: 2, a: 1 } })).toEqual([]);
    expect(diffFields({ d: new Date("2026-01-01T00:00:00Z") }, { d: new Date("2026-02-01T00:00:00Z") })[0]).toEqual({ field: "d", before: "2026-01-01T00:00:00.000Z", after: "2026-02-01T00:00:00.000Z" });
  });
  it("NUNCA guarda secretos ni datos de salud de menores: solo que cambiaron", () => {
    const d = diffFields({ passwordHash: "abc", accessToken: "tok1", allergies: "maní", medicalAlerts: "asma", bloodType: "O+", name: "A" }, { passwordHash: "xyz", accessToken: "tok2", allergies: "lácteos", medicalAlerts: null, bloodType: "A+", name: "B" });
    const json = JSON.stringify(d);
    for (const leaked of ["abc", "xyz", "tok1", "tok2", "maní", "lácteos", "asma", "O+", "A+"]) expect(json).not.toContain(leaked);
    expect(d.find((c) => c.field === "passwordHash")).toEqual({ field: "passwordHash", before: MASK_SECRET, after: MASK_SECRET });
    expect(d.find((c) => c.field === "medicalAlerts")).toEqual({ field: "medicalAlerts", before: MASK_SENSITIVE, after: null });
    expect(d.find((c) => c.field === "name")).toEqual({ field: "name", before: "A", after: "B" });
  });
  it("valores largos se recortan a 500 y hay un tope de campos", () => {
    const d = diffFields({ n: "x".repeat(900) }, { n: "y".repeat(900) });
    expect(d[0]!.before!.length).toBe(500); expect(d[0]!.after!.endsWith("…")).toBe(true);
    const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`f${i}`, i]));
    expect(diffFields({}, many).length).toBe(40);
  });
});

describe("permisos por usuario (V2-8)", () => {
  it("sin excepciones, exactamente los permisos del rol", () => {
    expect(hasPermission("RECEPTION", "cash:use")).toBe(true); expect(hasPermission("RECEPTION", "reports:view")).toBe(false);
    expect(effectivePermissions("RECEPTION", [])).toEqual(effectivePermissions("RECEPTION"));
  });
  it("DENY quita y GRANT añade; el resto no cambia", () => {
    const o = [{ permission: "cash:use", effect: "DENY" as const }, { permission: "reports:view", effect: "GRANT" as const }];
    expect(hasPermission("RECEPTION", "cash:use", o)).toBe(false); expect(hasPermission("RECEPTION", "reports:view", o)).toBe(true);
    expect(hasPermission("RECEPTION", "families:write", o)).toBe(true);
  });
  it("jamás se conceden los permisos de administración; el propietario no tiene excepciones", () => {
    expect(overrideProblem("ADMIN", { permission: "users:manage", effect: "GRANT" })).toMatch(/solo lo tiene el propietario/);
    expect(overrideProblem("RECEPTION", { permission: "settings:manage", effect: "GRANT" })).toMatch(/no se puede conceder/);
    expect(hasPermission("RECEPTION", "users:manage", [{ permission: "users:manage", effect: "GRANT" }])).toBe(false);
    expect(overrideProblem("OWNER", { permission: "cash:use", effect: "DENY" })).toMatch(/conserva todos/);
    expect(hasPermission("OWNER", "cash:use", [{ permission: "cash:use", effect: "DENY" }])).toBe(true);
    expect(overrideProblem("SUPERADMIN", { permission: "cash:use", effect: "GRANT" })).not.toBeNull();
  });
  it("excepciones inválidas se ignoran: desconocidas, redundantes o sin nada que quitar", () => {
    expect(overrideProblem("RECEPTION", { permission: "inventada:cosa", effect: "GRANT" })).toBe("Permiso desconocido");
    expect(overrideProblem("RECEPTION", { permission: "cash:use", effect: "GRANT" })).toMatch(/ya incluye/);
    expect(overrideProblem("RECEPTION", { permission: "reports:view", effect: "DENY" })).toMatch(/no incluye/);
    expect(effectivePermissions("RECEPTION", [{ permission: "inventada:cosa", effect: "GRANT" }])).toEqual(effectivePermissions("RECEPTION"));
  });
  it("el módulo contratado sigue mandando: un permiso concedido no abre un módulo que el establecimiento no tiene", () => {
    const o = [{ permission: "reports:view", effect: "GRANT" as const }];
    expect(tenantCan("RECEPTION", ["PLAYGROUND"], "reports:view", o)).toBe(false);
    expect(tenantCan("RECEPTION", ["REPORTS"], "reports:view", o)).toBe(true);
  });
  it("catálogo de permisos conocido: incluye los de V2-4 a V2-6", () => {
    for (const p of ["pos:use", "memberships:sell", "workshops:run", "cash:authorize"]) expect(ALL_PERMISSIONS).toContain(p);
  });
});

import { PERMISSION_GROUPS, PERMISSION_LABEL, unlabeledPermissions } from "@/lib/rbac/labels";
describe("etiquetas de permisos (V2-8)", () => {
  it("todo permiso tiene etiqueta y grupo, y ninguno está repetido ni sobra", () => {
    expect(unlabeledPermissions()).toEqual([]);
    const all = PERMISSION_GROUPS.flatMap((g) => g.permissions);
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual([...ALL_PERMISSIONS].sort());
    expect(Object.keys(PERMISSION_LABEL).sort()).toEqual([...ALL_PERMISSIONS].sort());
  });
});
