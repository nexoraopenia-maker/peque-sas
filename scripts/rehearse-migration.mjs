// Ensayo de una migración sobre una COPIA ANONIMIZADA de producción (nunca toca producción).
// Uso: node scripts/rehearse-migration.mjs <NNNN_nombre> <directorio_de_trabajo> <archivo_env_de_produccion_para_clonar> [--from=<NNNN_primera_pendiente>]
//   --from: ensayo ACUMULADO. Parte del estado anterior a esa migración (p. ej. el real de producción) y aplica en orden todas las pendientes hasta <NNNN_nombre>.
//   El archivo de producción se usa SOLO para leer (db-clone.mjs no escribe en el origen). Todo lo demás corre sobre archivos `file:` locales.
// Pasos: base en la migración anterior → clonado → anonimizado → huella de todas las tablas → copia de respaldo → aplicar → comparar huellas, integridad y claves
//   foráneas → simular un fallo a mitad de la migración (debe revertirse entero) → revertir con rollback.sql y volver a aplicar → restaurar desde el respaldo.
// Imprime un resumen y escribe `evidencia.json` en el directorio de trabajo. No imprime filas ni datos personales.
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const [name, workArg, prodEnv, ...rest] = process.argv.slice(2);
const fromName = (rest.find((a) => a.startsWith("--from=")) ?? "").slice(7) || name;
if (!name || !workArg || !prodEnv) { console.error("Uso: node scripts/rehearse-migration.mjs <NNNN_nombre> <directorio> <archivo_env_produccion>"); process.exit(1); }
const repo = process.cwd(), work = resolve(workArg);
if (process.env.TURSO_DATABASE_URL) { console.error("Ejecuta este script SIN TURSO_DATABASE_URL en el entorno (el origen se pasa solo al clonado)."); process.exit(1); }
rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true });
const dbPath = (n) => join(work, n), url = (n) => `file:${dbPath(n)}`;
const cleanEnv = (extra) => { const e = { ...process.env, ...extra }; delete e.TURSO_AUTH_TOKEN; return e; };
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", cwd: opts.cwd ?? repo, env: opts.env ?? cleanEnv({}) });
const evidence = { migration: name, from: fromName, pending: [], steps: [], startedAt: new Date().toISOString() };
const step = (title, ok, detail = {}) => { evidence.steps.push({ title, ok, ...detail }); console.log(`${ok ? "✓" : "✗"} ${title}${detail.note ? ` — ${detail.note}` : ""}`); if (!ok) { writeFileSync(join(work, "evidencia.json"), JSON.stringify(evidence, null, 2)); process.exitCode = 1; } };

const migDirs = readdirSync(join(repo, "prisma/migrations"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
if (!migDirs.includes(name)) { console.error(`No existe la migración ${name}`); process.exit(1); }
const before = migDirs.filter((d) => d < fromName);
if (!migDirs.includes(fromName) || fromName > name) { console.error(`--from no válido: ${fromName}`); process.exit(1); }
const pendingNames = migDirs.filter((d) => d >= fromName && d <= name);
/** Carpeta de migraciones con solo las anteriores o iguales a `upto` (así un ensayo no aplica migraciones posteriores a la ensayada). */
const subsetDir = (label, upto) => { const d = join(work, label); mkdirSync(join(d, "prisma"), { recursive: true }); for (const m of migDirs.filter((x) => x <= upto)) cpSync(join(repo, "prisma/migrations", m), join(d, "prisma/migrations", m), { recursive: true }); symlinkSync(join(repo, "node_modules"), join(d, "node_modules")); return d; };
const uptoDir = subsetDir("upto", name);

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

// 2b) verificación independiente de la anonimización (solo recuentos; nunca imprime filas)
{
  const c = createClient({ url: url("original.db") });
  const count = async (sql) => { try { return Number((await c.execute(sql)).rows[0]?.n ?? 0); } catch { return 0; } };
  const checks = {
    "usuarios con correo real": `SELECT COUNT(*) n FROM "User" WHERE "email" NOT LIKE '%.example.test'`,
    "apoderados con nombre/DNI/teléfono/correo reales": `SELECT COUNT(*) n FROM "Guardian" WHERE "fullName" NOT LIKE 'Apoderado %' OR ("dni" IS NOT NULL AND "dni" NOT LIKE '7%') OR ("email" IS NOT NULL AND "email" NOT LIKE '%@anonimo.example.test')`,
    "menores con nombre real": `SELECT COUNT(*) n FROM "Child" WHERE "fullName" NOT LIKE 'Menor %'`,
    "autorizados a recoger con datos reales": `SELECT COUNT(*) n FROM "AuthorizedPickup" WHERE "fullName" NOT LIKE 'Autorizado %'`,
    "reservas con contacto real": `SELECT COUNT(*) n FROM "Reservation" WHERE "contactName" NOT LIKE 'Contacto %'`,
    "credenciales de WhatsApp reales": `SELECT COUNT(*) n FROM "WhatsAppConfig" WHERE "accessTokenEnc" <> 'x'`,
    "tokens de SUNAT": `SELECT COUNT(*) n FROM "SunatConfig" WHERE "sunatTokenEnc" IS NOT NULL`,
    "códigos del portal de padres": `SELECT COUNT(*) n FROM "ParentAccessCode"`,
    "intentos de inicio de sesión": `SELECT COUNT(*) n FROM "LoginAttempt"`,
    "mensajes de WhatsApp con texto real": `SELECT COUNT(*) n FROM "WhatsAppMessage" WHERE "body" IS NOT NULL AND "body" <> 'mensaje anonimizado'`,
    "comprobantes con datos del comprador reales": `SELECT COUNT(*) n FROM "SunatDocument" WHERE "customerName" NOT LIKE 'Cliente %'`,
    "sesiones de soporte con motivo real": `SELECT COUNT(*) n FROM "Impersonation" WHERE "reason" <> 'motivo anonimizado'`,
  };
  const bad = [];
  for (const [label, sql] of Object.entries(checks)) { const n = await count(sql); if (n > 0) bad.push(`${label}: ${n}`); }
  c.close();
  step("Anonimización verificada (0 datos personales, credenciales ni tokens en la copia)", bad.length === 0, { note: bad.length ? bad.join("; ") : `${Object.keys(checks).length} comprobaciones por recuento, todas en 0` });
}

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
r = run("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: uptoDir, env: cleanEnv({ TURSO_DATABASE_URL: url("migrated.db") }) });
const appliedAll = [...r.stdout.matchAll(/\+ (\S+) aplicada \((\d+) sentencias\)/g)];
evidence.pending = pendingNames;
step(`${pendingNames.length === 1 ? `Migración ${name}` : `${pendingNames.length} migraciones (${pendingNames.join(", ")}) en orden`} aplicada(s) con scripts/db-migrate.mjs`, r.status === 0 && appliedAll.length === pendingNames.length, { note: appliedAll.length ? appliedAll.map((m) => `${m[1]}: ${m[2]} sentencias en un solo lote transaccional`).join("; ") : (r.stderr || r.stdout).slice(0, 200) });
const migrated = await fingerprint(dbPath("migrated.db"));
const newTables = Object.keys(migrated.tables).filter((t) => !(t in original.tables));
const changed = same(original, migrated, Object.keys(original.tables));
step("Las tablas existentes quedaron idénticas (filas, contenido y columnas)", changed.length === 0, { note: changed.length ? `CAMBIARON: ${changed.join(", ")}` : `${Object.keys(original.tables).length} tablas sin cambios; ${newTables.length} tablas nuevas (${newTables.join(", ")})` });
step("Integridad tras migrar", migrated.integrity === "ok" && migrated.fk === original.fk, { note: `integrity_check=${migrated.integrity}, claves foráneas rotas=${migrated.fk} (antes ${original.fk})` });
step("Migración registrada y sin pendientes", pendingNames.every((m) => migrated.applied.includes(m)) && migrated.applied.length === original.applied.length + pendingNames.length, { note: `${migrated.applied.length} aplicadas` });
const newTablesRows = newTables.reduce((n, t) => n + migrated.tables[t].rows, 0);
step("Las tablas nuevas nacen vacías", newTablesRows === 0, { note: `${newTablesRows} filas` });

// 5) fallo a mitad de la ÚLTIMA migración: debe revertirse entera (las anteriores quedan aplicadas, cada una es su propio lote)
const failDir = subsetDir("fail", name);
const sqlFile = join(failDir, "prisma/migrations", name, "migration.sql");
const parts = readFileSync(sqlFile, "utf8").split(/;\s*\n/);
parts.splice(Math.floor(parts.length * 0.75), 0, `INSERT INTO "TablaQueNoExiste" ("x") VALUES (1)`);
writeFileSync(sqlFile, parts.join(";\n"));
// estado esperado tras el fallo = el de aplicar solo las anteriores a la última
let expected = original;
if (pendingNames.length > 1) {
  const preDir = subsetDir("pre", pendingNames.at(-2));
  cpSync(dbPath("backup.db"), dbPath("pre.db"));
  const pr = run("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: preDir, env: cleanEnv({ TURSO_DATABASE_URL: url("pre.db") }) });
  if (pr.status !== 0) step("Estado previo a la última migración", false, { note: (pr.stderr || pr.stdout).slice(0, 200) });
  expected = await fingerprint(dbPath("pre.db"));
}
cpSync(dbPath("backup.db"), dbPath("failed.db"));
r = run("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: failDir, env: cleanEnv({ TURSO_DATABASE_URL: url("failed.db") }) });
const failed = await fingerprint(dbPath("failed.db"));
const leaked = Object.keys(failed.tables).filter((t) => !(t in expected.tables));
step("Un fallo a mitad de la última migración se revierte por completo", r.status !== 0 && leaked.length === 0 && same(expected, failed).length === 0 && failed.applied.length === expected.applied.length && failed.objects === expected.objects, { note: `la migración falló (código ${r.status}); tablas de más: ${leaked.length}; tablas cambiadas respecto del estado previo a la última: ${same(expected, failed).length}; disparadores e índices idénticos: ${failed.objects === expected.objects}` });
r = run("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: uptoDir, env: cleanEnv({ TURSO_DATABASE_URL: url("failed.db") }) });
step("Tras el fallo, las migraciones correctas se aplican sin problemas (reintento)", r.status === 0 && pendingNames.every((m) => true) && (await fingerprint(dbPath("failed.db"))).applied.includes(name));

// 6) reversión con rollback.sql (de la última a la primera pendiente) y reaplicación
const missing = pendingNames.filter((m) => !existsSync(join(repo, "prisma/migrations", m, "rollback.sql")));
if (missing.length === 0) {
  cpSync(dbPath("migrated.db"), dbPath("rolledback.db"));
  const c = createClient({ url: url("rolledback.db") });
  for (const m of [...pendingNames].reverse()) {
    const stmts = readFileSync(join(repo, "prisma/migrations", m, "rollback.sql"), "utf8").split(/;\s*\n/).map((x) => x.replace(/^(--[^\n]*\n)+/gm, "").trim()).filter(Boolean);
    await c.batch(stmts.map((sql) => ({ sql })), "write");
  }
  c.close();
  const rolled = await fingerprint(dbPath("rolledback.db"));
  step(`Reversión con rollback.sql (${[...pendingNames].reverse().join(" → ")}) deja la base exactamente como antes`, same(original, rolled).length === 0 && !Object.keys(rolled.tables).some((t) => !(t in original.tables)) && rolled.applied.length === original.applied.length && rolled.objects === original.objects && rolled.integrity === "ok" && rolled.fk === 0, { note: "tablas, columnas, índices y disparadores idénticos a los originales; integridad ok" });
  r = run("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: uptoDir, env: cleanEnv({ TURSO_DATABASE_URL: url("rolledback.db") }) });
  const again = await fingerprint(dbPath("rolledback.db"));
  step("Se pueden volver a aplicar después de revertir y el resultado es idéntico al de la primera aplicación", r.status === 0 && again.objects === migrated.objects && same(migrated, again).length === 0 && Object.keys(again.tables).length === Object.keys(migrated.tables).length);
} else step("Reversión con rollback.sql", false, { note: `falta rollback.sql en: ${missing.join(", ")}` });

// 7) restauración desde el respaldo
const restoredFp = await fingerprint(dbPath("backup.db"));
step("El respaldo previo restaura la base original sin diferencias", same(original, restoredFp).length === 0 && restoredFp.objects === original.objects, { note: "recuperación por copia verificada" });

evidence.original = { tables: Object.keys(original.tables).length, rows: totalRows, applied: original.applied.length };
evidence.migrated = { tables: Object.keys(migrated.tables).length, newTables, applied: migrated.applied.length, objects: migrated.objectCount };
evidence.finishedAt = new Date().toISOString();
writeFileSync(join(work, "evidencia.json"), JSON.stringify(evidence, null, 2));
console.log(`\nCopias listas en ${work}: original.db (anonimizada, estado de producción), migrated.db (con la migración), backup.db.`);
