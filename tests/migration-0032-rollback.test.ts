import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// V2-10: la 0032 RECONSTRUYE MenuProduct (SQLite no permite cambiar un CHECK). Con datos reales de las plantillas nuevas se comprueba
// la aplicación, la reversión manual y la reaplicación: filas conservadas, plantillas nuevas degradadas a GENERIC solo al revertir,
// restricciones e índice únicos intactos, integridad y claves foráneas correctas, y la fila de _app_migrations coherente.
const dir = mkdtempSync(join(tmpdir(), "peques-0032-"));
const raw = createClient({ url: `file:${join(dir, "m.db")}` });
const dirs = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const split = (sql: string) => sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));
const read = (n: string, file: string) => split(readFileSync(`prisma/migrations/${n}/${file}`, "utf8"));
const now = new Date().toISOString();
async function apply(names: string[]) {
  for (const n of names) await raw.batch([...read(n, "migration.sql").map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [n, "t"] }], "write");
}
const rollback = (n: string) => raw.batch(read(n, "rollback.sql").map((s) => ({ sql: s })), "write");
const templates = async () => Object.fromEntries((await raw.execute(`SELECT "productId","template","visible","featured","allowHalves","promoLabel","promoPriceCents","sortOrder" FROM "MenuProduct" ORDER BY "productId"`)).rows.map((r) => [String(r.productId), { template: r.template, visible: Number(r.visible), featured: Number(r.featured), allowHalves: Number(r.allowHalves), promoLabel: r.promoLabel, promoPriceCents: r.promoPriceCents === null ? null : Number(r.promoPriceCents), sortOrder: Number(r.sortOrder) }]));
const integrity = async () => ({
  integrity: String((await raw.execute("PRAGMA integrity_check")).rows[0]![0]),
  fk: (await raw.execute("PRAGMA foreign_key_check")).rows.length,
});
const tracked = async (n: string) => (await raw.execute({ sql: `SELECT COUNT(*) AS c FROM _app_migrations WHERE name = ?`, args: [n] })).rows[0]!.c as number;
const T = "t-0032";
const row = (id: string, tpl: string, extra = "") => raw.execute({ sql: `INSERT INTO "MenuProduct" ("id","tenantId","productId","template","visible","featured","allowHalves","promoLabel","promoPriceCents","sortOrder","updatedAt") VALUES (?,?,?,?,1,${extra || "0,0,NULL,NULL,0"},?)`, args: [`mp-${id}`, T, id, tpl, now] });

describe("migración 0032 (reconstrucción de MenuProduct): aplicación, reversión y reaplicación con datos", () => {
  let before: Awaited<ReturnType<typeof templates>> = {};
  beforeAll(async () => {
    await raw.execute("CREATE TABLE IF NOT EXISTS _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    await apply(dirs.filter((m) => m <= "0031_menu_qr"));
    await raw.execute({ sql: `INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES ('p1','Plan',?,5,9900,?)`, args: [JSON.stringify(["PLAYGROUND", "INVENTORY", "POS"]), now] });
    await raw.execute({ sql: `INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [T, "Cafetería", "ludoteca", "ACTIVE", "p1", JSON.stringify(["PLAYGROUND", "INVENTORY", "POS"]), now, now] });
    for (const p of ["burger", "pizza", "shake", "dessert", "drink", "generic"]) await raw.execute({ sql: `INSERT INTO "Product" ("id","tenantId","name","priceCents","stock","minStock","isActive","updatedAt") VALUES (?,?,?,1000,10,0,1,?)`, args: [p, T, p, now] });
    // estado previo a la 0032 (las plantillas nuevas no existen todavía)
    await row("burger", "BURGER", `1,1,'Oferta',1500,3`); await row("pizza", "PIZZA"); await row("generic", "GENERIC");
  }, 120000);
  afterAll(() => { raw.close(); rmSync(dir, { recursive: true, force: true }); });

  it("antes de la 0032 la base rechaza las plantillas nuevas", async () => {
    await expect(row("shake", "SHAKE")).rejects.toThrow(/CHECK/i);
    before = await templates();
  });

  it("al aplicar la 0032 las filas existentes quedan idénticas, el índice único sobrevive y las plantillas nuevas se aceptan", async () => {
    await apply(["0032_menu_templates"]);
    expect(await templates()).toEqual(before);
    for (const [p, t] of [["shake", "SHAKE"], ["dessert", "DESSERT"], ["drink", "DRINK"]] as const) await row(p, t);
    await expect(row("shake", "SHAKE")).rejects.toThrow(/UNIQUE/i);                                   // el índice (tenantId, productId) existe
    await expect(row("bogus", "HOLOGRAMA")).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "MenuProduct" SET "promoLabel" = ? WHERE "productId" = 'pizza'`, args: ["x".repeat(41)] })).rejects.toThrow(/CHECK/i);   // el CHECK de la promoción sobrevive
    expect(await integrity()).toEqual({ integrity: "ok", fk: 0 });
    expect(await tracked("0032_menu_templates")).toBe(1);
  });

  it("la reversión conserva TODAS las filas, degrada solo SHAKE/DESSERT/DRINK a GENERIC y restaura el CHECK anterior", async () => {
    const withNew = await templates();
    expect(Object.keys(withNew).sort()).toEqual(["burger", "dessert", "drink", "generic", "pizza", "shake"]);
    await rollback("0032_menu_templates");
    const after = await templates();
    expect(Object.keys(after).sort()).toEqual(Object.keys(withNew).sort());                          // ninguna fila perdida
    for (const p of ["shake", "dessert", "drink"]) expect(after[p]).toEqual({ ...withNew[p]!, template: "GENERIC" });
    for (const p of ["burger", "pizza", "generic"]) expect(after[p]).toEqual(withNew[p]);            // lo demás, intacto (incluida la promoción)
    await expect(raw.execute({ sql: `UPDATE "MenuProduct" SET "template" = 'SHAKE' WHERE "productId" = 'generic'` })).rejects.toThrow(/CHECK/i);
    await expect(row("shake", "SHAKE")).rejects.toThrow(/UNIQUE|CHECK/i);
    expect(await integrity()).toEqual({ integrity: "ok", fk: 0 });
    expect(await tracked("0032_menu_templates")).toBe(0);                                             // vuelve a figurar como pendiente
  });

  it("al reaplicar la 0032 todo vuelve a funcionar y los datos revertidos siguen siendo válidos", async () => {
    const reverted = await templates();
    await apply(["0032_menu_templates"]);
    expect(await templates()).toEqual(reverted);
    await raw.execute({ sql: `UPDATE "MenuProduct" SET "template" = 'DESSERT' WHERE "productId" = 'shake'` });
    expect((await templates())["shake"]!.template).toBe("DESSERT");
    expect(await integrity()).toEqual({ integrity: "ok", fk: 0 });
    expect(await tracked("0032_menu_templates")).toBe(1);
  });

  it("revertir 0032 y luego 0031 deja la base sin tablas de la carta, con sus filas de aplicación borradas", async () => {
    await rollback("0032_menu_templates"); await rollback("0031_menu_qr");
    const names = (await raw.execute(`SELECT name FROM sqlite_master WHERE name LIKE 'Menu%' OR name LIKE '%Option'`)).rows.map((r) => String(r.name));
    expect(names).toEqual([]);
    expect(await tracked("0031_menu_qr")).toBe(0);
    expect(await integrity()).toEqual({ integrity: "ok", fk: 0 });
    expect(Number((await raw.execute(`SELECT COUNT(*) AS c FROM "Product" WHERE "tenantId" = '${T}'`)).rows[0]!.c)).toBe(6);   // el catálogo no se toca
  });
});
