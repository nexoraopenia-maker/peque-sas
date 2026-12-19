import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { EXPECTED_MIGRATIONS } from "@/lib/db/expected-migrations";
import { analyze, migrationNames } from "./support/migration-analysis";

// V2-10: análisis ESTÁTICO de la cadena de migraciones: numeración, duplicados, dependencias entre fases y lo que cada migración toca de lo ya existente.
// Falla si una migración nueva referencia algo que no existe todavía, repite un objeto, toca algo de producción (0025) sin estar declarado o carece de reversión.
const all = analyze("0025_time_accounts");
const pending = all.filter((m) => m.name > "0025_time_accounts");

describe("cadena de migraciones: orden, duplicados y dependencias", () => {
  it("la numeración es consecutiva (0001…última), sin repetidos ni huecos, y coincide con la lista esperada del código", () => {
    const names = migrationNames();
    names.forEach((n, i) => expect(Number(n.slice(0, 4)), n).toBe(i + 1));
    expect(new Set(names.map((n) => n.slice(0, 4))).size).toBe(names.length);
    expect([...EXPECTED_MIGRATIONS]).toEqual(names);
    expect(new Set(all.map((m) => m.checksum)).size).toBe(all.length);     // ninguna migración es copia de otra
  });

  it("ninguna migración repite una tabla, índice o disparador vivo, ni referencia algo que aún no existe", () => {
    for (const m of all) expect(m.problems, `${m.name}: ${m.problems.join(" | ")}`).toEqual([]);
  });

  it("toda migración pendiente (posterior a producción) tiene su reversión; las históricas nunca la tuvieron", () => {
    for (const m of pending) expect(m.hasRollback, m.name).toBe(true);
  });

  it("las dependencias entre migraciones solo apuntan hacia atrás y las nuevas solo dependen de lo ya existente", () => {
    for (const m of all) for (const d of m.dependsOnMigrations) expect(d < m.name, `${m.name} depende de ${d}`).toBe(true);
    const map = Object.fromEntries(pending.map((m) => [m.name, m.dependsOnMigrations.filter((d) => d > "0025_time_accounts")]));
    // cadena real entre las pendientes (si se aplicara una sin sus requisitos, fallaría): se documenta en la matriz
    expect(map["0026_ludoteca_v2"]).toEqual([]);
    expect(map["0033_security"]).toEqual([]);                              // permisos y auditoría no dependen de ninguna fase V2
    expect(map["0032_menu_templates"]).toEqual(["0031_menu_qr"]);          // reconstruye MenuProduct: exige la 0031
    expect(map["0034_account_move_hardening"]).toEqual(["0028_pos_caja"]);   // endurece el disparador que creó la 0028
    expect(map["0031_menu_qr"]).toEqual(["0028_pos_caja"]);                // opciones de comandas y cuentas: exige el POS
    expect(map["0035_ux_comercial"]).toEqual(["0028_pos_caja"]);           // la geometría de las mesas referencia DiningTable (creada en la 0028)
    for (const n of ["0027_catalog_recipes", "0029_memberships", "0030_workshops"]) expect(map[n], n).toEqual([]);   // independientes entre sí
    for (const [name, deps] of Object.entries(map)) for (const d of deps) expect(pending.some((p) => p.name === d), `${name} → ${d}`).toBe(true);
  });

  it("lo que las migraciones pendientes tocan de lo que YA existe en producción (0025) es exactamente esto, y nada más", () => {
    const touched = Object.fromEntries(pending.filter((m) => m.touchesExisting.length).map((m) => [m.name, m.touchesExisting]));
    expect(touched).toEqual({
      "0028_pos_caja": [
        "DROP TRIGGER AccountLine_immutable (de AccountLine)",
        "CREATE TRIGGER AccountLine_immutable ON AccountLine",
        "CREATE TRIGGER AccountLine_move_logged ON AccountLine",
      ],
      "0034_account_move_hardening": [
        "DROP TRIGGER AccountLine_move_logged (de AccountLine)",
        "CREATE TRIGGER AccountLine_move_logged ON AccountLine",
      ],
    });
    // además: ninguna pendiente hace ALTER TABLE ni UPDATE/DELETE/INSERT sobre tablas de producción (no cambia ninguna columna ni fila existente)
    for (const m of pending) for (const t of m.touchesExisting) expect(t, m.name).not.toMatch(/^(ALTER TABLE|UPDATE|DELETE|INSERT)/);
  });

  it("la única reconstrucción de tabla de las pendientes (0032) afecta a una tabla creada en la 0031, no a una de producción", () => {
    const m = all.find((x) => x.name === "0032_menu_templates")!;
    expect(m.tablesCreated).toEqual(["MenuProduct"]);                      // MenuProduct_new renombrada
    const t31 = all.find((x) => x.name === "0031_menu_qr")!;
    expect(t31.tablesCreated).toContain("MenuProduct");
    expect(m.touchesExisting).toEqual([]);                                 // MenuProduct no existía en 0025
  });

  it("(informe) escribe el análisis si se pide", () => {
    if (process.env.MATRIX_OUT) writeFileSync(process.env.MATRIX_OUT, JSON.stringify(all, null, 2));
    expect(all.length).toBeGreaterThanOrEqual(34);
  });
});

// MANIFIESTO APROBADO del lote PENDIENTE sobre la producción actual: la base (lo que producción tiene hoy), las migraciones exactas (huella SHA-256 de
// migration.sql y rollback.sql, tablas que crean, lo que tocan y de qué dependen) y el resultado esperado. Lo leen prod-preflight y db-apply-guarded.
// Si cualquier archivo cambia después de la aprobación, esta prueba falla. Para regenerarlo a propósito: UPDATE_MANIFEST=1 npx vitest run tests/migrations-deps.test.ts
// El lote anterior (0026–0034, aplicado el 19/12/2026) queda como evidencia en docs/evidencia/migraciones-aplicadas-0026-0034.json.
const MANIFEST = "docs/evidencia/migraciones-esperadas.json";
const PROD_BASE = { ultima: "0034_account_move_hardening", migraciones: 34, tablas: 130, huellaEsquema: "baf7cec60e7a702faa69c857", codigo: "95d15d8" };
const AFTER = { migraciones: 35, tablas: 133, huellaEsquema: "615e95adb0b7a4f6060994de" };
const sinceBase = analyze(PROD_BASE.ultima).filter((m) => m.name > PROD_BASE.ultima);
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
const currentManifest = () => ({
  descripcion: `Lote pendiente sobre producción (${PROD_BASE.migraciones} migraciones, hasta ${PROD_BASE.ultima}; código ${PROD_BASE.codigo}).`,
  base: PROD_BASE,
  despues: AFTER,
  migraciones: sinceBase.map((m) => ({ name: m.name, statements: m.statements, tablesCreated: m.tablesLiveAfter, migrationSha256: sha(`prisma/migrations/${m.name}/migration.sql`), rollbackSha256: sha(`prisma/migrations/${m.name}/rollback.sql`), touchesExisting: m.touchesExisting, dependsOn: m.dependsOnMigrations.filter((d) => d > PROD_BASE.ultima) })),
});
describe("manifiesto del lote pendiente sobre producción", () => {
  it("coincide EXACTAMENTE con los archivos actuales (nombre, huellas, tablas que crean y lo que tocan)", () => {
    if (process.env.UPDATE_MANIFEST === "1") writeFileSync(MANIFEST, JSON.stringify(currentManifest(), null, 2) + "\n");
    const approved = JSON.parse(readFileSync(MANIFEST, "utf8"));
    expect(approved.migraciones.map((m: { name: string }) => m.name)).toEqual(["0035_ux_comercial"]);
    expect(currentManifest()).toEqual(approved);
  });
  it("la 0035 es aditiva: crea tres tablas y no toca NADA de lo que producción ya tiene (ni tablas, ni columnas, ni disparadores, ni filas)", () => {
    const m = sinceBase.find((x) => x.name === "0035_ux_comercial")!;
    expect(m.tablesCreated.slice().sort()).toEqual(["DiningTableLayout", "FloorPlan", "TenantBranding"]);
    expect(m.touchesExisting).toEqual([]);
    expect(m.hasRollback).toBe(true);
  });
  it("el lote ya aplicado (0026–0034) se conserva como evidencia y sus huellas siguen siendo las de los archivos", () => {
    const old = JSON.parse(readFileSync("docs/evidencia/migraciones-aplicadas-0026-0034.json", "utf8"));
    expect(old.migraciones.map((m: { name: string }) => m.name)).toEqual(["0026_ludoteca_v2", "0027_catalog_recipes", "0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening"]);
    for (const m of old.migraciones) { expect(sha(`prisma/migrations/${m.name}/migration.sql`), m.name).toBe(m.migrationSha256); expect(sha(`prisma/migrations/${m.name}/rollback.sql`), m.name).toBe(m.rollbackSha256); }
  });
});
