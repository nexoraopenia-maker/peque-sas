// Ensayo de una migración sobre una COPIA ANONIMIZADA de producción (nunca toca producción).
// Uso: node scripts/rehearse-migration.mjs <NNNN_nombre> <directorio_de_trabajo> <archivo_env_de_produccion_para_clonar>
//   El archivo de producción se usa SOLO para leer (db-clone.mjs no escribe en el origen). Todo lo demás corre sobre archivos `file:` locales.
// Pasos: base en la migración anterior → clonado → anonimizado → huella de todas las tablas → copia de respaldo → aplicar → comparar huellas, integridad y claves
//   foráneas → simular un fallo a mitad de la migración (debe revertirse entero) → revertir con rollback.sql y volver a aplicar → restaurar desde el respaldo.
// Imprime un resumen y escribe `evidencia.json` en el directorio de trabajo. No imprime filas ni datos personales.
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const [name, workArg, prodEnv] = process.argv.slice(2);
if (!name || !workArg || !prodEnv) { console.error("Uso: node scripts/rehearse-migration.mjs <NNNN_nombre> <directorio> <archivo_env_produccion>"); process.exit(1); }
const repo = process.cwd(), work = resolve(workArg);
if (process.env.TURSO_DATABASE_URL) { console.error("Ejecuta este script SIN TURSO_DATABASE_URL en el entorno (el origen se pasa solo al clonado)."); process.exit(1); }
rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true });
const dbPath = (n) => join(work, n), url = (n) => `file:${dbPath(n)}`;
const cleanEnv = (extra) => { const e = { ...process.env, ...extra }; delete e.TURSO_AUTH_TOKEN; return e; };
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", cwd: opts.cwd ?? repo, env: opts.env ?? cleanEnv({}) });
const evidence = { migration: name, steps: [], startedAt: new Date().toISOString() };
const step = (title, ok, detail = {}) => { evidence.steps.push({ title, ok, ...detail }); console.log(`${ok ? "✓" : "✗"} ${title}${detail.note ? ` — ${detail.note}` : ""}`); if (!ok) { writeFileSync(join(work, "evidencia.json"), JSON.stringify(evidence, null, 2)); process.exitCode = 1; } };

const migDirs = readdirSync(join(repo, "prisma/migrations"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
if (!migDirs.includes(name)) { console.error(`No existe la migración ${name}`); process.exit(1); }
const before = migDirs.filter((d) => d < name);

// 1) base en la migración anterior (misma que producción)
const baseDir = join(work, "base"); mkdirSync(join(baseDir, "prisma"), { recursive: true });
for (const d of before) cpSync(join(repo, "prisma/migrations", d), join(baseDir, "prisma/migrations", d), { recursive: true });
symlinkSync(join(repo, "node_modules"), join(baseDir, "node_modules"));
let r = run("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: baseDir, env: cleanEnv({ TURSO_DATABASE_URL: url("original.db") }) });
step(`Base creada con ${before.length} migraciones (hasta ${before.at(-1)})`, r.status === 0, { note: `${before.length} aplicadas` });

// 2) clonado de solo lectura desde producción y anonimización inmediata
r = run("node", [`--env-file=${prodEnv}`, join(repo, "scripts/db-clone.mjs"), url("original.db")]);
const cloned = /Clonadas (\d+) filas de (\d+) tablas/.exec(r.stdout);
step("Copia de producción clonada (solo lectura sobre el origen; sin credenciales de WhatsApp/SUNAT/portal)", r.status === 0 && !!cloned, { note: cloned ? `${cloned[1]} filas, ${cloned[2]} tablas` : r.stderr.slice(0, 200) });
r = run("node", [join(repo, "scripts/anonymize-copy.mjs"), url("original.db")]);
step("Datos personales anonimizados", r.status === 0, { note: r.stdout.trim().slice(0, 160) });

// 3) huellas
async function fingerprint(file) {
  const c = createClient({ url: `file:${file}` });
  const names = (await c.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> '_app_migrations' ORDER BY name`)).rows.map((x) => String(x.name));
  const tables = {};
  for (const t of names) {
    const rows = (await c.execute(`SELECT * FROM "${t}" ORDER BY rowid`)).rows;
    const h = createHash("sha256");
    for (const row of rows) h.update(JSON.stringify(Object.values(row).map((v) => (typeof v === "bigint" ? String(v) : v instanceof ArrayBuffer ? Buffer.from(v).toString("base64") : v)))).update("\n");
    const cols = (await c.execute(`PRAGMA table_info("${t}")`)).rows.map((x) => `${x.name}:${x.type}:${x.notnull}:${x.dflt_value}:${x.pk}`).join("|");
    tables[t] = { rows: rows.length, data: h.digest("hex").slice(0, 16), columns: createHash("sha256").update(cols).digest("hex").slice(0, 16) };
  }
  const objs = (await c.execute(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('index','trigger') AND name NOT LIKE 'sqlite_%' ORDER BY name`)).rows.map((x) => `${x.type}:${x.name}:${x.tbl_name}:${x.sql}`);
  const applied = (await c.execute(`SELECT name FROM _app_migrations ORDER BY name`)).rows.map((x) => String(x.name));
  const integrity = String((await c.execute(`PRAGMA integrity_check`)).rows[0]?.integrity_check);
  const fk = (await c.execute(`PRAGMA foreign_key_check`)).rows.length;
  c.close();
  return { tables, objects: createHash("sha256").update(objs.join("\n")).digest("hex").slice(0, 16), objectCount: objs.length, applied, integrity, fk };
}
const same = (a, b, only) => Object.keys(a.tables).filter((t) => !only || only.includes(t)).filter((t) => JSON.stringify(a.tables[t]) !== JSON.stringify(b.tables[t]));
const original = await fingerprint(dbPath("original.db"));
const totalRows = Object.values(original.tables).reduce((n, t) => n + t.rows, 0);
step("Huella inicial de todas las tablas", true, { note: `${Object.keys(original.tables).length} tablas, ${totalRows} filas, integrity_check=${original.integrity}, claves foráneas rotas=${original.fk}` });

// 4) respaldo y aplicación real de la migración (el mismo script que se usaría en producción, pero sobre la copia)
cpSync(dbPath("original.db"), dbPath("backup.db"));
cpSync(dbPath("original.db"), dbPath("migrated.db"));
r = run("node", [join(repo, "scripts/db-migrate.mjs")], { env: cleanEnv({ TURSO_DATABASE_URL: url("migrated.db") }) });
const applied = /\+ (\S+) aplicada \((\d+) sentencias\)/.exec(r.stdout);
step(`Migración ${name} aplicada con scripts/db-migrate.mjs`, r.status === 0 && !!applied, { note: applied ? `${applied[2]} sentencias en un solo lote transaccional` : (r.stderr || r.stdout).slice(0, 200) });
const migrated = await fingerprint(dbPath("migrated.db"));
const newTables = Object.keys(migrated.tables).filter((t) => !(t in original.tables));
const changed = same(original, migrated, Object.keys(original.tables));
step("Las tablas existentes quedaron idénticas (filas, contenido y columnas)", changed.length === 0, { note: changed.length ? `CAMBIARON: ${changed.join(", ")}` : `${Object.keys(original.tables).length} tablas sin cambios; ${newTables.length} tablas nuevas (${newTables.join(", ")})` });
step("Integridad tras migrar", migrated.integrity === "ok" && migrated.fk === original.fk, { note: `integrity_check=${migrated.integrity}, claves foráneas rotas=${migrated.fk} (antes ${original.fk})` });
step("Migración registrada y sin pendientes", migrated.applied.includes(name) && migrated.applied.length === original.applied.length + 1, { note: `${migrated.applied.length} aplicadas` });
const newTablesRows = newTables.reduce((n, t) => n + migrated.tables[t].rows, 0);
step("Las tablas nuevas nacen vacías", newTablesRows === 0, { note: `${newTablesRows} filas` });

// 5) fallo a mitad de la migración: debe revertirse entero
const failDir = join(work, "fail"); mkdirSync(join(failDir, "prisma"), { recursive: true });
cpSync(join(repo, "prisma/migrations"), join(failDir, "prisma/migrations"), { recursive: true });
symlinkSync(join(repo, "node_modules"), join(failDir, "node_modules"));
const sqlFile = join(failDir, "prisma/migrations", name, "migration.sql");
const parts = readFileSync(sqlFile, "utf8").split(/;\s*\n/);
parts.splice(Math.floor(parts.length * 0.75), 0, `INSERT INTO "TablaQueNoExiste" ("x") VALUES (1)`);
writeFileSync(sqlFile, parts.join(";\n"));
cpSync(dbPath("backup.db"), dbPath("failed.db"));
r = run("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: failDir, env: cleanEnv({ TURSO_DATABASE_URL: url("failed.db") }) });
const failed = await fingerprint(dbPath("failed.db"));
const leaked = Object.keys(failed.tables).filter((t) => !(t in original.tables));
step("Un fallo a mitad de la migración se revierte por completo", r.status !== 0 && leaked.length === 0 && same(original, failed).length === 0 && failed.applied.length === original.applied.length, { note: `la migración falló (código ${r.status}), tablas nuevas que quedaron: ${leaked.length}, tablas existentes cambiadas: ${same(original, failed).length}` });
r = run("node", [join(repo, "scripts/db-migrate.mjs")], { env: cleanEnv({ TURSO_DATABASE_URL: url("failed.db") }) });
step("Tras el fallo, la migración correcta se aplica sin problemas (reintento)", r.status === 0 && (await fingerprint(dbPath("failed.db"))).applied.includes(name));

// 6) reversión con rollback.sql y reaplicación
const rb = join(repo, "prisma/migrations", name, "rollback.sql");
if (existsSync(rb)) {
  cpSync(dbPath("migrated.db"), dbPath("rolledback.db"));
  const c = createClient({ url: url("rolledback.db") });
  const stmts = readFileSync(rb, "utf8").split(/;\s*\n/).map((s) => s.replace(/^(--[^\n]*\n)+/gm, "").trim()).filter(Boolean);
  await c.batch(stmts.map((sql) => ({ sql })), "write"); c.close();
  const rolled = await fingerprint(dbPath("rolledback.db"));
  step("Reversión con rollback.sql deja la base exactamente como antes", same(original, rolled).length === 0 && !Object.keys(rolled.tables).some((t) => !(t in original.tables)) && rolled.applied.length === original.applied.length && rolled.objects === original.objects, { note: "tablas, columnas, índices y disparadores idénticos a los originales" });
  r = run("node", [join(repo, "scripts/db-migrate.mjs")], { env: cleanEnv({ TURSO_DATABASE_URL: url("rolledback.db") }) });
  step("Se puede volver a aplicar después de revertir", r.status === 0 && (await fingerprint(dbPath("rolledback.db"))).applied.includes(name));
} else step("Reversión con rollback.sql", false, { note: "no existe rollback.sql en la migración" });

// 7) restauración desde el respaldo
const restoredFp = await fingerprint(dbPath("backup.db"));
step("El respaldo previo restaura la base original sin diferencias", same(original, restoredFp).length === 0 && restoredFp.objects === original.objects, { note: "recuperación por copia verificada" });

evidence.original = { tables: Object.keys(original.tables).length, rows: totalRows, applied: original.applied.length };
evidence.migrated = { tables: Object.keys(migrated.tables).length, newTables, applied: migrated.applied.length };
evidence.finishedAt = new Date().toISOString();
writeFileSync(join(work, "evidencia.json"), JSON.stringify(evidence, null, 2));
console.log(`\nCopias listas en ${work}: original.db (anonimizada, estado de producción), migrated.db (con la migración), backup.db.`);
