// Verificación PREVIA y POSTERIOR a la intervención de migraciones. SOLO LECTURA (no escribe nada en la base). No imprime filas ni secretos.
// Uso (previa):   node --env-file=.env.prod.local scripts/prod-preflight.mjs --phase=pre  --expect-commit=<sha> [--health-url=https://…] [--backup-manifest=<manifest.json>]
// Uso (posterior): node --env-file=.env.prod.local scripts/prod-preflight.mjs --phase=post --expect-commit=<sha> [--health-url=https://…]
//   CRON_SECRET (si está en el entorno) se usa solo para pedir el detalle de /api/health; nunca se imprime.
// Criterios DUROS (cualquier ✗ ⇒ código de salida 1 ⇒ NO continuar):
//   pre : commit exacto y árbol limpio · las migraciones del lote y sus reversiones = manifiesto aprobado · la base tiene EXACTAMENTE las migraciones de la BASE del manifiesto
//         con los checksums del repositorio y ninguna del lote · ninguna tabla nueva existe aún · integridad y claves foráneas · huella del esquema = la de la base · /api/health ok
//   post: base + lote registradas (con su checksum) · las tablas de cada migración presentes · número de tablas y huella del esquema = «despues» del manifiesto · integridad · /api/health ok
//   La base, el lote y el resultado esperado salen de docs/evidencia/migraciones-esperadas.json (no hay valores fijos en este script).
// Informativo (⚠, no bloquea): diferencias frente al respaldo inmediatamente anterior (actividad normal del establecimiento durante la ventana).
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { schemaDigest, snapshotAll } from "./backup-lib.mjs";

const arg = (k) => (process.argv.slice(2).find((a) => a.startsWith(`--${k}=`)) ?? "").slice(k.length + 3);
const phase = arg("phase") || "pre", expectCommit = arg("expect-commit"), healthUrl = arg("health-url"), backupManifest = arg("backup-manifest");
if (!["pre", "post"].includes(phase) || !expectCommit) { console.error("Uso: node --env-file=<entorno> scripts/prod-preflight.mjs --phase=pre|post --expect-commit=<sha> [--health-url=https://…] [--backup-manifest=<manifest.json>]"); process.exit(1); }
const url = process.env.TURSO_DATABASE_URL;
if (!url) { console.error("TURSO_DATABASE_URL no definida (usa --env-file)."); process.exit(1); }
let hard = 0, soft = 0;
const ok = (m) => console.log(`  ✓ ${m}`), bad = (m) => { hard++; console.log(`  ✗ ${m}`); }, warn = (m) => { soft++; console.log(`  ⚠ ${m}`); };
const check = (c, m) => (c ? ok(m) : bad(m));
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
console.log(`Verificación ${phase === "pre" ? "PREVIA" : "POSTERIOR"} — ${new Date().toISOString()}`);

// 1) código y migraciones exactas
console.log("Código y migraciones");
const head = git("rev-parse", "HEAD");
check(head.startsWith(expectCommit), `commit ${head.slice(0, 7)} ${head.startsWith(expectCommit) ? "= el esperado" : `≠ el esperado (${expectCommit})`}`);
check(git("status", "--porcelain") === "", "árbol de trabajo limpio (sin cambios sin commit)");
const approved = JSON.parse(readFileSync("docs/evidencia/migraciones-esperadas.json", "utf8"));
const manifest = approved.migraciones, BASE = approved.base, AFTER = approved.despues;
if (!BASE?.ultima || !AFTER?.huellaEsquema || !manifest?.length) { console.error("El manifiesto no tiene base, lote o resultado esperado."); process.exit(1); }
const dirs = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const TOTAL = BASE.migraciones + manifest.length;
check(dirs.length === TOTAL && dirs.at(-1) === manifest.at(-1).name, `la carpeta tiene ${dirs.length} migraciones (0001…${dirs.at(-1)}; esperadas ${TOTAL})`);
for (const m of manifest) {
  const same = sha(`prisma/migrations/${m.name}/migration.sql`) === m.migrationSha256 && sha(`prisma/migrations/${m.name}/rollback.sql`) === m.rollbackSha256;
  check(same, `${m.name}: migración y reversión idénticas al manifiesto aprobado`);
}

// 2) base de datos
console.log("Base de datos");
const c = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN, intMode: "bigint" });
const snap = await snapshotAll(c);                                   // instantánea única en 2 peticiones
const { objs, tables, integrity, fk } = snap;
const applied = new Map((await c.execute("SELECT name, checksum FROM _app_migrations ORDER BY name")).rows.map((r) => [String(r.name), String(r.checksum)]));
const fp = backupManifest ? snap.fp : null;
c.close();
const digest = schemaDigest(objs);
check(integrity === "ok" && fk === 0, `integrity_check=${integrity}, claves foráneas rotas=${fk}`);
const repoChecksum = (n) => createHash("sha256").update(readFileSync(`prisma/migrations/${n}/migration.sql`, "utf8")).digest("hex");
const old = dirs.filter((d) => d <= BASE.ultima);
if (phase === "pre") {
  check(applied.size === BASE.migraciones && old.length === BASE.migraciones && old.every((n) => applied.get(n) === repoChecksum(n)), `${applied.size} migraciones registradas; las ${BASE.migraciones} de producción (hasta ${BASE.ultima}) coinciden con el checksum del repositorio`);
  check(manifest.every((m) => !applied.has(m.name)), "ninguna de las migraciones nuevas está aplicada todavía");
  const created = [...new Set(manifest.flatMap((m) => m.tablesCreated))];
  check(created.every((t) => !tables.includes(t)), `ninguna de las ${created.length} tablas nuevas existe todavía (sin conflictos)`);
  check(tables.length === BASE.tablas, `${tables.length} tablas (${BASE.tablas - 1} de la aplicación + _app_migrations)`);
  check(digest.startsWith(BASE.huellaEsquema), `huella del esquema = la de producción conocida (${digest.slice(0, 12)}…)`);
} else {
  check(applied.size === TOTAL && dirs.every((n) => applied.has(n)), `${applied.size} migraciones registradas (${TOTAL} esperadas)`);
  check(manifest.every((m) => applied.get(m.name) === m.migrationSha256 || applied.get(m.name) === repoChecksum(m.name)), `las ${manifest.length} nuevas constan con el checksum del repositorio`);
  const created = [...new Set(manifest.flatMap((m) => m.tablesCreated))];
  check(created.every((t) => tables.includes(t)), `las ${created.length} tablas nuevas existen`);
  check(tables.length === AFTER.tablas, `${tables.length} tablas (${AFTER.tablas - 1} de la aplicación + _app_migrations)`);
  check(digest.startsWith(AFTER.huellaEsquema), `huella del esquema = la ensayada (${digest.slice(0, 12)}…)`);
}
if (backupManifest && fp) {
  const m = JSON.parse(readFileSync(backupManifest, "utf8"));
  const diff = Object.keys(m.tables).filter((t) => !fp[t] || fp[t].rows !== m.tables[t].rows || fp[t].sha256 !== m.tables[t].sha256);
  if (diff.length === 0) ok("el contenido coincide con el respaldo indicado (no hubo actividad desde entonces)");
  else warn(`${diff.length} tabla(s) difieren del respaldo indicado (actividad normal desde que se hizo): ${diff.slice(0, 12).join(", ")}${diff.length > 12 ? "…" : ""}`);
}

// 3) salud de la aplicación
if (healthUrl) {
  console.log("Salud de la aplicación");
  try {
    const r = await fetch(`${healthUrl.replace(/\/$/, "")}/api/health`, { cache: "no-store" });
    const b = await r.json();
    check(r.status === 200 && b.status === "ok", `/api/health público: HTTP ${r.status}, status=${b.status}`);
    if (process.env.CRON_SECRET) {
      const d = await (await fetch(`${healthUrl.replace(/\/$/, "")}/api/health`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, cache: "no-store" })).json();
      check(d.db === true, "/api/health detalle: base conectada");
      check(Array.isArray(d.env?.errors) && d.env.errors.length === 0, `/api/health detalle: errores de entorno=${d.env?.errors?.length ?? "?"}`);
      const want = phase === "pre" ? BASE.migraciones : TOTAL;
      check(d.schema?.ok === true && d.schema?.applied === want, `/api/health detalle: migraciones aplicadas=${d.schema?.applied} (esperadas por el código desplegado: ${d.schema?.expected}), pendientes=${d.schema?.pending?.length ?? "?"}`);
    } else warn("CRON_SECRET no está en el entorno: se omite el detalle de /api/health");
  } catch (e) { bad(`/api/health no responde: ${String(e.message).slice(0, 80)}`); }
}
console.log(hard ? `\nNO CONTINUAR: ${hard} criterio(s) duro(s) incumplido(s)${soft ? `, ${soft} aviso(s)` : ""}.` : `\nCRITERIOS CUMPLIDOS${soft ? ` (${soft} aviso informativo)` : ""}: se puede ${phase === "pre" ? "continuar" : "dar por buena la intervención"}.`);
process.exit(hard ? 1 : 0);
