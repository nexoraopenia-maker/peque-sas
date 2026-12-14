import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { filterDestinations, isPaletteShortcut, moveSelection } from "@/lib/search/palette";

const dest = [
  { href: "/dashboard", label: "Dashboard", group: "Operación" }, { href: "/playground", label: "Ludoteca", group: "Operación" }, { href: "/reservations", label: "Reservas", group: "Operación" },
  { href: "/cash-register", label: "Caja", group: "Finanzas" }, { href: "/families", label: "Familias", group: "Clientes" }, { href: "/settings/automations", label: "Automatizaciones", group: "Configuración" },
];

describe("paleta de búsqueda: destinos del menú", () => {
  it("filtra por nombre sin tildes ni mayúsculas y por grupo; con la búsqueda vacía muestra los primeros", () => {
    expect(filterDestinations(dest, "").map((d) => d.label)).toEqual(["Dashboard", "Ludoteca", "Reservas", "Caja", "Familias", "Automatizaciones"]);
    expect(filterDestinations(dest, "RESERV").map((d) => d.label)).toEqual(["Reservas"]);
    expect(filterDestinations(dest, "automatizacion").map((d) => d.label)).toEqual(["Automatizaciones"]);
    expect(filterDestinations(dest, "configuracion").map((d) => d.label)).toEqual(["Automatizaciones"]);       // por grupo, sin tilde
    expect(filterDestinations(dest, "finanzas caja").map((d) => d.label)).toEqual(["Caja"]);                    // todas las palabras deben coincidir
    expect(filterDestinations(dest, "zzz")).toEqual([]);
    expect(filterDestinations(dest, "", 3)).toHaveLength(3);
  });
  it("solo ofrece los destinos que recibe: lo que el servidor ya filtró por rol y módulos no se puede inventar aquí", () => {
    expect(filterDestinations([{ href: "/families", label: "Familias", group: "Clientes" }], "caja")).toEqual([]);
  });
  it("la selección con el teclado es circular y segura con listas vacías", () => {
    expect(moveSelection(0, 1, 3)).toBe(1); expect(moveSelection(2, 1, 3)).toBe(0); expect(moveSelection(0, -1, 3)).toBe(2);
    expect(moveSelection(-1, 1, 3)).toBe(0); expect(moveSelection(-1, -1, 3)).toBe(2); expect(moveSelection(0, 1, 0)).toBe(-1);
  });
  it("el atajo es Ctrl+K o Cmd+K (no Alt ni Shift)", () => {
    const e = (o: object) => ({ key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });
    expect(isPaletteShortcut(e({ ctrlKey: true }))).toBe(true); expect(isPaletteShortcut(e({ metaKey: true, key: "K" }))).toBe(true);
    expect(isPaletteShortcut(e({}))).toBe(false); expect(isPaletteShortcut(e({ ctrlKey: true, shiftKey: true }))).toBe(false); expect(isPaletteShortcut(e({ ctrlKey: true, key: "j" }))).toBe(false);
  });
});

describe("búsqueda global: cableado de seguridad", () => {
  const src = readFileSync("lib/search/global.ts", "utf8");
  it("cada fuente exige su permiso Y su módulo (userCan) y todas las consultas llevan el tenantId de la sesión", () => {
    expect(src).toContain('userCan(user, "families:read")'); expect(src).toContain('userCan(user, "reservations:read")'); expect(src).toContain('userCan(user, "dashboard:view")');
    expect(src).not.toMatch(/user\.tenantId\s*:/);                                          // el establecimiento nunca viene del navegador
    expect((src.match(/db\.\w+\.findMany/g) ?? []).length).toBe((src.match(/findMany\(\{\s*where: \{ tenantId/g) ?? []).length);    // toda lectura por el ORM filtra por tenantId
    expect(src).toContain('WHERE r."tenantId" = ?');                                                                                      // y la consulta SQL también
  });
  it("la acción exige sesión y limita el texto; un solo listener del atajo por pantalla", () => {
    expect(readFileSync("actions/search.ts", "utf8")).toContain("requireUser()");
    const shell = readFileSync("components/dashboard/app-shell.tsx", "utf8");
    expect((shell.match(/<CommandPalette/g) ?? []).length).toBe(2);
    expect(shell).toContain("shortcut={false}");
  });
});
