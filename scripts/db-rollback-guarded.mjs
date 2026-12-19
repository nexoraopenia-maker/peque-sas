// Reversión de ESQUEMA con guardas (de la última migración a la primera indicada). NO restaura datos ni código: ver docs/REVERSIBILIDAD.md.
// Uso:  node --env-file=<entorno> scripts/db-rollback-guarded.mjs --to=<primera del lote, p. ej. 0035_ux_comercial>   (SIMULACRO: dice qué haría y si sería seguro)
//       node --env-file=<entorno> scripts/db-rollback-guarded.mjs --to=<primera del lote> --execute   (revierte)
// SE NIEGA (código 1, sin tocar nada) si:
//   · alguna tabla que se borraría tiene filas (se perderían datos) o AccountMove tiene registros (hay cargos que ya cambiaron de cuenta y no volverían a su origen);
//   · una migración a revertir no está aplicada en el orden esperado.
// Cada rollback.sql va en UN lote transaccional con el borrado de su fila de _app_migrations. Al terminar comprueba que el esquema coincide con el de ANTES de las migraciones.
// Contra una base que NO sea local ni de pruebas exige CONFIRM_PRODUCTION_ROLLBACK="REVERTIR hasta <migración>" en el entorno (autorización expresa).
import { createClient } from "@libsql/client";
import { readFileSync } from "node:fs";
import { schemaDigest, snapshotAll } from "./backup-lib.mjs";

const arg = (k) => (process.argv.slice(2).find((a) => a.startsWith(`--${k}=`)) ?? "").slice(k.length + 3);
const execute = process.argv.includes("--execute"), to = arg("to");
const url = process.env.TURSO_DATABASE_URL;
if (!url || !to) { console.error("Uso: node --env-file=<entorno> scripts/db-rollback-guarded.mjs --to=<migración> [--execute]"); process.exit(1); }
const isSafe = /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url) || url.startsWith("file:") || /(dev|test|staging)/i.test(url);
if (execute && !isSafe && process.env.CONFIRM_PRODUCTION_ROLLBACK !== `REVERTIR hasta ${to}`) { console.error(`Base NO de pruebas: hace falta CONFIRM_PRODUCTION_ROLLBACK="REVERTIR hasta ${to}" (autorización expresa). Abortado.`); process.exit(1); }
const approved = JSON.parse(readFileSync("docs/evidencia/migraciones-esperadas.json", "utf8"));
const manifest = approved.migraciones;
const idx = manifest.findIndex((m) => m.name === to);
if (idx < 0) { console.error(`${to} no está entre las migraciones del lote aprobado (${manifest.map((m) => m.name).join(", ")}).`); process.exit(1); }
const plan = manifest.slice(idx).reverse();
const rbSplit = (sql) => sql.split(/;\s*\n/).map((x) => x.replace(/^(--[^\n]*\n)+/gm, "").trim()).filter(Boolean);
const SCHEMA_BEFORE = approved.base.huellaEsquema;                  // huella del esquema de producción ANTES del lote (base del manifiesto)
const c = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN, intMode: "bigint" });

const s0 = await snapshotAll(c);
const problems = [];
for (const m of plan) {
  if (!s0.applied.includes(m.name)) { problems.push(`${m.name} no está aplicada (no se puede revertir fuera de orden)`); continue; }
  const rows = [...new Set(m.tablesCreated)].filter((t) => s0.fp[t]).map((t) => [t, s0.fp[t].rows]).filter(([, n]) => n > 0);
  if (rows.length) problems.push(`${m.name}: se perderían datos de ${rows.map(([t, n]) => `${t} (${n})`).join(", ")}`);
}
if (plan.some((m) => m.name === "0028_pos_caja") && s0.fp["AccountMove"]?.rows) problems.push(`AccountMove tiene ${s0.fp["AccountMove"].rows} registro(s): hay cargos que cambiaron de cuenta y la reversión de la 0028 no los devuelve a su origen`);
console.log(`${execute ? "EJECUCIÓN" : "SIMULACRO"} — revertir ${plan.map((m) => m.name.slice(0, 4)).join(" → ")} (hasta ${to})`);
if (problems.length) { for (const p of problems) console.log(`  ✗ ${p}`); console.log("\n⛔ NO SEGURO: no se revierte nada. Usa el despliegue anterior de Vercel (el esquema se queda) o restaura datos desde el respaldo (docs/REVERSIBILIDAD.md)."); c.close(); process.exit(1); }
console.log("  ✓ todas las tablas que se borrarían están vacías y no hay cargos movidos: la reversión de esquema es segura");
if (!execute) { console.log("\nSimulacro terminado: no se escribió nada."); c.close(); process.exit(0); }
for (const m of plan) {
  await c.batch(rbSplit(readFileSync(`prisma/migrations/${m.name}/rollback.sql`, "utf8")).map((s) => ({ sql: s })), "write");
  const s = await snapshotAll(c);
  const ok = !s.applied.includes(m.name) && s.integrity === "ok" && s.fk === 0;
  console.log(`${ok ? "✓" : "✗"} ${m.name} revertida (integrity=${s.integrity}, claves foráneas rotas=${s.fk}, ${s.tables.length} tablas)`);
  if (!ok) { console.log("⛔ PARADA: la comprobación posterior falló. No se continúa."); c.close(); process.exit(4); }
}
const end = await snapshotAll(c); c.close();
const back = idx === 0;
console.log(back ? (schemaDigest(end.objs).startsWith(SCHEMA_BEFORE) ? `\n✓ El esquema es IDÉNTICO al de producción anterior a las migraciones (huella ${SCHEMA_BEFORE.slice(0, 8)}…).` : "\n✗ El esquema NO coincide con el de producción anterior: revisar antes de nada más.") : "\nReversión parcial terminada.");
process.exit(back && !schemaDigest(end.objs).startsWith(SCHEMA_BEFORE) ? 4 : 0);
