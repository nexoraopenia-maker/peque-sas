// Respaldo COMPLETO y consistente de una base Turso/libSQL hacia archivos locales. SOLO LEE el origen.
// Uso:  node --env-file=.env.prod.local scripts/db-backup.mjs <directorio_destino>
// (el origen sale de TURSO_DATABASE_URL / TURSO_AUTH_TOKEN del archivo de entorno que se pase de forma explícita)
//
// Qué genera, dentro de <directorio_destino>/<fecha UTC>/ (directorio 0700, archivos 0600):
//   backup.db        base SQLite local con el esquema EXACTO (tablas, índices, disparadores) y TODAS las filas, incluidas credenciales cifradas y hashes
//   backup.sql       volcado de texto reproducible con `turso db shell` o `sqlite3` (mismo contenido que backup.db)
//   manifest.json    fecha, filas y huella SHA-256 por tabla, huella del esquema, migraciones aplicadas, tamaños y huellas de los archivos
//   SHA256SUMS       huellas de los archivos
// Consistencia: todas las tablas se leen dentro de UNA transacción de lectura (instantánea única); no se escribe en el origen.
// Seguridad: el respaldo contiene datos personales y credenciales cifradas REALES. Guárdalo fuera del repositorio; este script no imprime filas ni valores.
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { columnsOf, quoteId, readSchemaObjects, schemaDigest, sqlLiteral, tableHasher, fingerprintAll } from "./backup-lib.mjs";

const outRoot = process.argv[2];
const srcUrl = process.env.TURSO_DATABASE_URL;
if (!srcUrl || !outRoot) { console.error("Uso: node --env-file=<origen> scripts/db-backup.mjs <directorio_destino>"); process.exit(1); }
if (resolve(outRoot).startsWith(resolve(process.cwd()) + "/") && !process.env.ALLOW_BACKUP_INSIDE_REPO) { console.error("El destino está dentro del repositorio. Elige un directorio fuera (el respaldo contiene datos reales)."); process.exit(1); }

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const dir = join(resolve(outRoot), stamp);
if (existsSync(dir)) { console.error("El directorio de destino ya existe. Abortado."); process.exit(1); }
mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
const dbFile = join(dir, "backup.db"), sqlFile = join(dir, "backup.sql");

const src = createClient({ url: srcUrl, authToken: process.env.TURSO_AUTH_TOKEN, intMode: "bigint" });
const dst = createClient({ url: `file:${dbFile}`, intMode: "bigint" });
const step = (ok, msg) => { console.log(`${ok ? "✓" : "✗"} ${msg}`); if (!ok) process.exitCode = 1; };

// 1) lectura en una sola transacción de lectura (instantánea consistente)
const tx = await src.transaction("read");
const startedAt = new Date().toISOString();
const objs = await (async () => (await tx.execute(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL`)).rows.map((r) => ({ type: String(r.type), name: String(r.name), tbl: String(r.tbl_name), sql: String(r.sql) })))();
const tables = objs.filter((o) => o.type === "table");
const sourceSchema = schemaDigest(objs);
await dst.execute("PRAGMA foreign_keys = OFF");
for (const t of tables) await dst.execute(t.sql);

const snapshot = {}; let totalRows = 0;
for (const t of tables) {
  const cols = (await tx.execute(`PRAGMA table_info(${quoteId(t.name)})`)).rows.map((r) => String(r.name));
  const h = tableHasher(); const ins = `INSERT INTO ${quoteId(t.name)} (${cols.map(quoteId).join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
  for (let off = 0; ; off += 500) {
    const rows = (await tx.execute(`SELECT * FROM ${quoteId(t.name)} ORDER BY rowid LIMIT 500 OFFSET ${off}`)).rows;
    if (rows.length) await dst.batch(rows.map((r) => ({ sql: ins, args: cols.map((c) => r[c]) })), "write");
    for (const r of rows) h.add(cols, r);
    if (rows.length < 500) break;
  }
  snapshot[t.name] = h.done(); totalRows += snapshot[t.name].rows;
}
const migrationsApplied = snapshot["_app_migrations"] ? (await tx.execute(`SELECT name FROM _app_migrations ORDER BY name`)).rows.map((r) => String(r.name)) : [];
const finishedReading = new Date().toISOString();
tx.close();
step(true, `Instantánea leída en una transacción de lectura: ${tables.length} tablas, ${totalRows} filas (${startedAt} → ${finishedReading})`);

// 2) índices, disparadores y vistas DESPUÉS de cargar los datos
for (const o of objs.filter((x) => x.type !== "table")) await dst.execute(o.sql);

// 3) verificación del archivo: esquema, huellas, integridad y claves foráneas
const dstObjs = await readSchemaObjects(dst);
step(schemaDigest(dstObjs) === sourceSchema, `Esquema idéntico al del origen (${objs.length} objetos: tablas, índices y disparadores)`);
const back = await fingerprintAll(dst);
const bad = Object.keys(snapshot).filter((t) => !back[t] || back[t].rows !== snapshot[t].rows || back[t].sha256 !== snapshot[t].sha256);
step(bad.length === 0 && Object.keys(back).length === Object.keys(snapshot).length, bad.length ? `Tablas con diferencias: ${bad.join(", ")}` : `Contenido idéntico al de la instantánea en las ${Object.keys(snapshot).length} tablas (huella SHA-256 por tabla)`);
const integrity = String((await dst.execute("PRAGMA integrity_check")).rows[0]?.[0]);
const fk = (await dst.execute("PRAGMA foreign_key_check")).rows.length;
step(integrity === "ok" && fk === 0, `integrity_check=${integrity}, claves foráneas rotas=${fk}`);

// 4) volcado de texto a partir del archivo ya verificado
const lines = ["-- Respaldo de PequesSaaS. Generado por scripts/db-backup.mjs. Contiene datos reales: no compartir ni subir al repositorio.", "PRAGMA foreign_keys=OFF;", "BEGIN TRANSACTION;"];
for (const t of tables) lines.push(`${t.sql};`);
for (const t of tables) {
  const cols = await columnsOf(dst, t.name);
  for (let off = 0; ; off += 500) {
    const rows = (await dst.execute(`SELECT * FROM ${quoteId(t.name)} ORDER BY rowid LIMIT 500 OFFSET ${off}`)).rows;
    for (const r of rows) lines.push(`INSERT INTO ${quoteId(t.name)} (${cols.map(quoteId).join(",")}) VALUES (${cols.map((c) => sqlLiteral(r[c])).join(",")});`);
    if (rows.length < 500) break;
  }
}
for (const o of objs.filter((x) => x.type !== "table")) lines.push(`${o.sql};`);
lines.push("COMMIT;", "");
writeFileSync(sqlFile, lines.join("\n"), { mode: 0o600 });
dst.close(); src.close();

// 5) manifiesto y huellas de archivos
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const manifest = {
  kind: "peques-saas-db-backup", version: 1, createdAt: startedAt, source: "Turso (base de producción; la URL no se registra)", method: "transacción de lectura única → backup.db (SQLite) + backup.sql (volcado de texto)",
  tool: "scripts/db-backup.mjs", snapshotReadStartedAt: startedAt, snapshotReadFinishedAt: finishedReading, schemaSha256: sourceSchema, schemaObjects: objs.length,
  tables: snapshot, totalRows, migrationsApplied, files: { "backup.db": { bytes: statSync(dbFile).size, sha256: sha(dbFile) }, "backup.sql": { bytes: statSync(sqlFile).size, sha256: sha(sqlFile) } },
};
writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 });
writeFileSync(join(dir, "SHA256SUMS"), `${manifest.files["backup.db"].sha256}  backup.db\n${manifest.files["backup.sql"].sha256}  backup.sql\n`, { mode: 0o600 });
for (const f of ["backup.db", "backup.sql", "manifest.json", "SHA256SUMS"]) chmodSync(join(dir, f), 0o600);
step(true, `Respaldo escrito en ${dir} (backup.db ${manifest.files["backup.db"].bytes} bytes, backup.sql ${manifest.files["backup.sql"].bytes} bytes; ${migrationsApplied.length} migraciones aplicadas registradas)`);
console.log(`BACKUP_DIR=${dir}`);
