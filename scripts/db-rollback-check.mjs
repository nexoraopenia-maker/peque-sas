// ¿Se puede revertir el ESQUEMA sin perder datos? SOLO LECTURA. Cuenta las filas de las tablas que cada migración creó (las que borraría su rollback.sql) y busca señales de que
// el código nuevo ya modificó datos EXISTENTES de forma que el rollback no puede deshacer (cargos movidos de cuenta).
// Uso:  node --env-file=<entorno> scripts/db-rollback-check.mjs
// Regla: una reversión de esquema es SEGURA solo si TODAS las tablas que borraría están vacías. Se revierte siempre de la última a la primera; el informe indica hasta dónde se puede
// retroceder sin perder nada. Código de salida 0 = la reversión completa del lote del manifiesto sería segura; 1 = habría pérdida de datos. No imprime filas.
import { createClient } from "@libsql/client";
import { readFileSync } from "node:fs";

const url = process.env.TURSO_DATABASE_URL;
if (!url) { console.error("TURSO_DATABASE_URL no definida (usa --env-file)."); process.exit(1); }
const manifest = JSON.parse(readFileSync("docs/evidencia/migraciones-esperadas.json", "utf8")).migraciones;
const c = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN, intMode: "bigint" });
const tx = await c.transaction("read");
const have = new Set((await tx.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)).rows.map((r) => String(r.name)));
const applied = new Set((await tx.execute("SELECT name FROM _app_migrations")).rows.map((r) => String(r.name)));
const count = async (t) => Number((await tx.execute(`SELECT COUNT(*) AS n FROM "${t}"`)).rows[0].n);
const report = [];
for (const m of [...manifest].reverse()) {
  if (!applied.has(m.name)) { report.push({ name: m.name, applied: false, rows: 0, detail: [] }); continue; }
  const detail = [];
  for (const t of m.tablesCreated) if (have.has(t)) { const n = await count(t); if (n) detail.push([t, n]); }
  report.push({ name: m.name, applied: true, rows: detail.reduce((s, [, n]) => s + n, 0), detail });
}
const moved = have.has("AccountMove") ? await count("AccountMove") : 0;       // cargos que cambiaron de cuenta: el rollback no los devuelve a la cuenta de origen
tx.close(); c.close();

console.log("Reversión de ESQUEMA (de la última a la primera) — qué se perdería con cada rollback.sql:");
let safeUpTo = null, blocked = false;
for (const r of report) {
  if (!r.applied) { console.log(`  · ${r.name}: no aplicada (nada que revertir)`); continue; }
  if (r.rows === 0 && !blocked) { safeUpTo = r.name; console.log(`  ✓ ${r.name}: tablas vacías — revertible sin pérdida`); }
  else { blocked = true; console.log(`  ✗ ${r.name}: ${r.rows} fila(s) se perderían (${r.detail.map(([t, n]) => `${t}: ${n}`).join(", ")}${r.rows === 0 ? "; bloqueada porque una posterior ya tiene datos" : ""})`); }
}
if (moved) console.log(`  ✗ AccountMove tiene ${moved} registro(s): hay cargos que cambiaron de cuenta con el código nuevo y el rollback de la 0028 NO los devuelve a su cuenta de origen`);
const fullySafe = !blocked && moved === 0;
console.log(fullySafe ? "\nREVERSIÓN DE ESQUEMA SEGURA: ninguna tabla nueva tiene datos." : `\nREVERSIÓN DE ESQUEMA NO SEGURA: se perderían datos${safeUpTo ? ` (solo se podría retroceder sin pérdida hasta ${safeUpTo})` : ""}. Vuelve al DESPLIEGUE anterior de Vercel (el esquema se queda) y, si hubiera corrupción, restaura datos desde el respaldo (docs/REVERSIBILIDAD.md).`);
process.exit(fullySafe ? 0 : 1);
