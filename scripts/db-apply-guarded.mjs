// Aplica las migraciones del lote aprobado (docs/evidencia/migraciones-esperadas.json) UNA POR UNA, con comprobaciones después de cada una y criterios objetivos de parada. Nunca revierte por su cuenta.
// Uso:  node --env-file=<entorno> scripts/db-apply-guarded.mjs                (SIMULACRO: muestra el plan y no escribe nada)
//       node --env-file=<entorno> scripts/db-apply-guarded.mjs --execute      (aplica)
// Opciones: --health-url=https://…  (consulta /api/health tras cada migración) · --max-seconds=20 (si una migración tarda más, se detiene antes de la siguiente)
// Seguridad:
//  · Solo aplica las migraciones del manifiesto aprobado (docs/evidencia/migraciones-esperadas.json) y comprueba su huella antes de enviarlas.
//  · Contra una base que NO sea local ni de desarrollo/pruebas exige además CONFIRM_PRODUCTION_MIGRATION="APLICAR <primera>-<última del lote, 4 dígitos> <7 primeros del commit>" en el entorno
//    (p. ej. «APLICAR 0035-0035 abc1234»): la frase cambia con cada lote y con cada commit.
//  · Cada migración va en UN lote transaccional con su fila de _app_migrations (todo o nada). Es idempotente: una ya aplicada se salta.
//  · Después de cada una verifica: tablas previas intactas (filas y definición), tablas nuevas = las del manifiesto y vacías, integridad y claves foráneas, registro.
//  · Parada (código de salida ≠ 0): error de la migración (la base queda como estaba), cualquier comprobación incumplida, lentitud, o /api/health ≠ ok.
// No imprime filas ni secretos.
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { snapshotAll } from "./backup-lib.mjs";

const arg = (k) => (process.argv.slice(2).find((a) => a.startsWith(`--${k}=`)) ?? "").slice(k.length + 3);
const execute = process.argv.includes("--execute"), healthUrl = arg("health-url"), maxSeconds = Number(arg("max-seconds") || 20);
const url = process.env.TURSO_DATABASE_URL;
if (!url) { console.error("TURSO_DATABASE_URL no definida (usa --env-file)."); process.exit(1); }
const isSafe = /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url) || url.startsWith("file:") || /(dev|test|staging)/i.test(url);
const manifest = JSON.parse(readFileSync("docs/evidencia/migraciones-esperadas.json", "utf8")).migraciones;
if (!manifest?.length) { console.error("El manifiesto no tiene migraciones pendientes."); process.exit(1); }
const RANGE = `${manifest[0].name.slice(0, 4)}-${manifest.at(-1).name.slice(0, 4)}`;
let commit = "desconocido"; try { commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { /* sin git: solo se admite en bases de pruebas */ }
if (execute && !isSafe && (commit === "desconocido" || process.env.CONFIRM_PRODUCTION_MIGRATION !== `APLICAR ${RANGE} ${commit.slice(0, 7)}`)) {
  console.error(`Base NO de pruebas: para ejecutar hace falta CONFIRM_PRODUCTION_MIGRATION="APLICAR ${RANGE} ${commit.slice(0, 7)}" (autorización expresa del propietario). Abortado.`); process.exit(1);
}
const split = (sql) => sql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?)*$/.test(s));
const sha = (t) => createHash("sha256").update(t).digest("hex");
const c = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN, intMode: "bigint" });
let stopped = null;
const stop = (code, msg) => { console.log(`\n⛔ PARADA: ${msg}`); stopped = code; };
console.log(`${execute ? "EJECUCIÓN" : "SIMULACRO (no se escribe nada)"} — commit ${commit.slice(0, 7)} — base ${isSafe ? "de pruebas/local" : "PRODUCCIÓN (confirmada)"}`);

async function snapshot() {
  const x = await snapshotAll(c);                                   // instantánea consistente en 2 peticiones
  delete x.fp["_app_migrations"];
  return { objs: x.objs, fp: x.fp, applied: x.applied, tables: Object.keys(x.fp), integrity: x.integrity, fk: x.fk };
}
const health = async () => { if (!healthUrl) return true; try { const r = await fetch(`${healthUrl.replace(/\/$/, "")}/api/health`, { cache: "no-store" }); return r.status === 200 && (await r.json()).status === "ok"; } catch { return false; } };
const same = (a, b, only) => (only ?? Object.keys(a.fp)).filter((t) => !b.fp[t] || a.fp[t].rows !== b.fp[t].rows || a.fp[t].sha256 !== b.fp[t].sha256);

// Validación PREVIA de todas las del manifiesto: si cualquiera difiere del manifiesto aprobado, no se aplica NINGUNA
const tampered = manifest.filter((m) => sha(readFileSync(`prisma/migrations/${m.name}/migration.sql`, "utf8")) !== m.migrationSha256).map((m) => m.name);
if (tampered.length) { stop(2, `archivo(s) distintos del manifiesto aprobado (${tampered.join(", ")}): no se aplica ninguna migración`); c.close(); process.exit(2); }
let state = await snapshot();
const planned = new Set(state.applied);                                  // en el simulacro, lo que «se aplicaría» cuenta como aplicado para las dependencias
if (state.integrity !== "ok" || state.fk !== 0) stop(2, `la base ya tiene problemas de integridad antes de empezar (integrity=${state.integrity}, claves foráneas rotas=${state.fk})`);
if (!stopped && !(await health())) stop(2, "/api/health no está ok antes de empezar");
for (const m of manifest) {
  if (stopped) break;
  const file = `prisma/migrations/${m.name}/migration.sql`, sql = readFileSync(file, "utf8");
  if (sha(sql) !== m.migrationSha256) { stop(2, `${m.name}: el archivo NO coincide con el manifiesto aprobado`); break; }
  if (state.applied.includes(m.name)) { console.log(`= ${m.name}: ya aplicada, se salta`); continue; }
  const missing = m.dependsOn.filter((d) => !planned.has(d));
  if (missing.length) { stop(2, `${m.name} depende de ${missing.join(", ")}, que no está aplicada`); break; }
  const st = split(sql);
  if (!execute) { planned.add(m.name); console.log(`· ${m.name}: se aplicaría (${st.length} sentencias, ${m.tablesCreated.length} tablas nuevas${m.touchesExisting.length ? `, ⚠ toca algo existente: ${m.touchesExisting.join("; ")}` : ""})`); continue; }
  const t0 = Date.now();
  try { await c.batch([...st.map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [m.name, sha(sql)] }], "write"); }
  catch (e) {
    const after = await snapshot().catch(() => null);
    const intact = after && after.applied.join() === state.applied.join() && !same(state, after).length && after.tables.length === state.tables.length;
    stop(3, `${m.name} falló al aplicarse (${String(e.message).slice(0, 120)}). Estado de la base: ${intact ? "INTACTO (el lote se revirtió por completo)" : "NO se pudo confirmar que esté intacto: verificar antes de seguir"}`); break;
  }
  const secs = (Date.now() - t0) / 1000;
  const post = await snapshot();
  const prev = new Set(state.tables), newT = post.tables.filter((t) => !prev.has(t));
  const changed = same(state, post, state.tables);
  const redef = state.objs.filter((o) => o.type === "table").filter((o) => post.objs.find((p) => p.type === o.type && p.name === o.name)?.sql !== o.sql).map((o) => o.name).filter((n) => !m.tablesCreated.includes(n));
  const wantNew = m.tablesCreated.filter((t) => !prev.has(t)), newRows = newT.reduce((s, t) => s + post.fp[t].rows, 0);
  const problems = [];
  if (changed.length || redef.length) problems.push(`tablas previas modificadas: ${[...changed, ...redef].join(", ")}`);
  if (newT.slice().sort().join() !== wantNew.slice().sort().join()) problems.push(`tablas nuevas distintas de las del manifiesto (esperadas ${wantNew.length}, creadas ${newT.length})`);
  if (newRows) problems.push(`las tablas nuevas deberían estar vacías (${newRows} filas)`);
  if (post.integrity !== "ok" || post.fk !== 0) problems.push(`integridad: integrity=${post.integrity}, claves foráneas rotas=${post.fk}`);
  if (!post.applied.includes(m.name)) problems.push("no quedó registrada");
  console.log(`${problems.length ? "✗" : "✓"} ${m.name}: ${st.length} sentencias en ${secs.toFixed(2)} s · ${newT.length} tablas nuevas vacías · tablas previas intactas · integridad ok`);
  state = post; planned.add(m.name);
  if (problems.length) { stop(4, `${m.name}: ${problems.join(" | ")}. NO se revierte automáticamente: decidir con docs/RUNBOOK_APLICACION_PRODUCCION.md`); break; }
  if (secs > maxSeconds) { stop(5, `${m.name} tardó ${secs.toFixed(1)} s (> ${maxSeconds} s): revisar la latencia antes de continuar`); break; }
  if (!(await health())) { stop(6, `/api/health dejó de estar ok tras ${m.name}`); break; }
}
c.close();
if (stopped) { console.log("La base conserva lo aplicado hasta la última migración correcta. Para retomar, corrige la causa y vuelve a ejecutar (las ya aplicadas se saltan)."); process.exit(stopped); }
console.log(execute ? "\n✓ Las migraciones pendientes se aplicaron y verificaron una a una. Ejecuta ahora la verificación posterior (prod-preflight.mjs --phase=post)." : "\nSimulacro terminado: no se escribió nada.");
