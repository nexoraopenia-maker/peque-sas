// Verifica un respaldo hecho con db-backup.mjs y PRUEBA LA RESTAURACIÓN en un entorno aislado (archivo local nuevo; nunca toca Turso).
// Uso:  node scripts/db-backup-verify.mjs <directorio_del_respaldo> [--migrations-upto=0025_time_accounts]
// Pasos: huellas de archivos → integridad del backup.db → huellas por tabla contra el manifiesto → restauración desde backup.sql en una base nueva
//        → mismas huellas, mismo esquema e integridad → db-migrate.mjs sobre la base restaurada (con las migraciones del estado respaldado) no debe aplicar nada.
// No imprime filas ni valores. Escribe verification.json en el directorio del respaldo.
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fingerprintAll, readSchemaObjects, schemaDigest } from "./backup-lib.mjs";

const [dirArg, ...rest] = process.argv.slice(2);
if (!dirArg) { console.error("Uso: node scripts/db-backup-verify.mjs <directorio_del_respaldo> [--migrations-upto=NNNN_nombre]"); process.exit(1); }
const dir = resolve(dirArg), repo = process.cwd();
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const upto = (rest.find((a) => a.startsWith("--migrations-upto=")) ?? "").slice(18) || [...manifest.migrationsApplied].sort().at(-1);
const results = []; const step = (ok, msg, extra = {}) => { results.push({ ok, msg, ...extra }); console.log(`${ok ? "✓" : "✗"} ${msg}`); if (!ok) process.exitCode = 1; };
const sha = (f) => createHash("sha256").update(readFileSync(join(dir, f))).digest("hex");
const sameFp = (a, b) => { const names = new Set([...Object.keys(a), ...Object.keys(b)]); return [...names].filter((t) => !a[t] || !b[t] || a[t].rows !== b[t].rows || a[t].sha256 !== b[t].sha256); };

// 1) archivos
for (const f of ["backup.db", "backup.sql"]) step(sha(f) === manifest.files[f].sha256, `${f}: huella SHA-256 coincide con el manifiesto`);
const sums = readFileSync(join(dir, "SHA256SUMS"), "utf8").trim().split("\n").map((l) => l.split(/\s+/));
step(sums.every(([h, f]) => sha(f) === h), "SHA256SUMS coincide con los archivos");

// 2) backup.db
const db = createClient({ url: `file:${join(dir, "backup.db")}`, intMode: "bigint" });
const integrity = String((await db.execute("PRAGMA integrity_check")).rows[0]?.[0]); const fk = (await db.execute("PRAGMA foreign_key_check")).rows.length;
step(integrity === "ok" && fk === 0, `backup.db: integrity_check=${integrity}, claves foráneas rotas=${fk}`);
const fpDb = await fingerprintAll(db);
const d1 = sameFp(manifest.tables, fpDb);
step(d1.length === 0, d1.length ? `backup.db difiere del manifiesto en: ${d1.join(", ")}` : `backup.db: ${Object.keys(fpDb).length} tablas, ${manifest.totalRows} filas, huella por tabla igual a la del manifiesto`);
step(schemaDigest(await readSchemaObjects(db)) === manifest.schemaSha256, "backup.db: esquema idéntico al registrado (tablas, índices, disparadores)");
db.close();

// 3) restauración desde el volcado de texto en una base NUEVA y aislada
const work = mkdtempSync(join(tmpdir(), "peques-restore-")); chmodSync(work, 0o700);
const restored = join(work, "restaurada.db");
const rdb = createClient({ url: `file:${restored}`, intMode: "bigint" });
await rdb.executeMultiple(readFileSync(join(dir, "backup.sql"), "utf8"));
const fpR = await fingerprintAll(rdb);
const d2 = sameFp(manifest.tables, fpR);
step(d2.length === 0, d2.length ? `la restauración difiere en: ${d2.join(", ")}` : `Restauración desde backup.sql en una base nueva: ${Object.keys(fpR).length} tablas y ${manifest.totalRows} filas idénticas (huella por tabla)`);
step(schemaDigest(await readSchemaObjects(rdb)) === manifest.schemaSha256, "Restauración: esquema idéntico (incluye los disparadores de inmutabilidad)");
const ri = String((await rdb.execute("PRAGMA integrity_check")).rows[0]?.[0]); const rf = (await rdb.execute("PRAGMA foreign_key_check")).rows.length;
step(ri === "ok" && rf === 0, `Restauración: integrity_check=${ri}, claves foráneas rotas=${rf}`);
rdb.close();

// 4) la base restaurada es la que espera la aplicación: db-migrate con las migraciones del estado respaldado no aplica nada
const migs = readdirSync(join(repo, "prisma/migrations"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().filter((n) => n <= upto);
const mdir = join(work, "mig"); mkdirSync(join(mdir, "prisma"), { recursive: true });
for (const m of migs) cpSync(join(repo, "prisma/migrations", m), join(mdir, "prisma/migrations", m), { recursive: true });
symlinkSync(join(repo, "node_modules"), join(mdir, "node_modules"));
const env = { ...process.env, TURSO_DATABASE_URL: `file:${restored}` }; delete env.TURSO_AUTH_TOKEN;
const r = spawnSync("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: mdir, env, encoding: "utf8" });
const out = r.stdout + r.stderr;
const appliedNow = (out.match(/^\+ /gm) ?? []).length, upToDate = (out.match(/^= /gm) ?? []).length;
step(r.status === 0 && appliedNow === 0 && upToDate === migs.length, `db-migrate sobre la base restaurada (${migs.length} migraciones hasta ${upto}): ${upToDate} al día con su checksum, ${appliedNow} aplicadas, código ${r.status}`);

rmSync(work, { recursive: true, force: true });
step(true, "Entorno aislado de restauración eliminado (nada se restauró sobre Turso)");
writeFileSync(join(dir, "verification.json"), JSON.stringify({ verifiedAt: new Date().toISOString(), allOk: results.every((x) => x.ok), steps: results }, null, 2), { mode: 0o600 });
console.log(results.every((x) => x.ok) ? "\nRESPALDO VERIFICADO: íntegro, completo y restaurable." : "\nVERIFICACIÓN FALLIDA: no uses este respaldo.");
