// Ensayo de las migraciones sobre un SERVIDOR libSQL NO PRODUCTIVO por el protocolo remoto (el mismo que usa la aplicación con Turso): transacciones,
// lotes, claves foráneas impuestas, escrituras concurrentes e interrupciones del cliente a mitad de un lote.
// Uso:  node scripts/rehearse-remote.mjs <URL> [--token-env=VARIABLE] [--out=archivo.json] [--from=0026_ludoteca_v2] [--to=0034_account_move_hardening]
//   <URL> debe ser un servidor local (127.0.0.1/localhost) o una base cuyo nombre indique dev/test/staging. PRODUCCIÓN SE RECHAZA.
//   La base debe estar EXACTAMENTE en el estado de producción (hasta 0025) y con datos anonimizados.
// Qué hace, por cada migración: fallo inyectado al 75 % (debe revertirse por completo) → aplicación con escrituras concurrentes midiendo bloqueos →
//   comprobaciones (tablas previas intactas, nuevas vacías, integridad, claves foráneas). Luego: reversión escalonada comparando con el estado previo,
//   prueba de INTERRUPCIÓN (el cliente se mata a mitad de un lote lento: queda todo o nada) y reaplicación final.
// No imprime filas ni valores.
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fingerprintAll, readSchemaObjects, schemaDigest } from "./backup-lib.mjs";

const [url, ...rest] = process.argv.slice(2);
const opt = (k) => (rest.find((a) => a.startsWith(`--${k}=`)) ?? "").slice(k.length + 3);
if (!url) { console.error("Uso: node scripts/rehearse-remote.mjs <URL> [--token-env=VAR] [--out=archivo.json]"); process.exit(1); }
const local = /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url);
if (!local && !/(dev|test|staging)/i.test(url)) { console.error("Destino rechazado: no es un servidor local ni una base de desarrollo/pruebas."); process.exit(1); }
if (process.env.TURSO_DATABASE_URL && process.env.TURSO_DATABASE_URL === url) { console.error("El destino coincide con TURSO_DATABASE_URL del entorno. Abortado."); process.exit(1); }
const token = opt("token-env") ? process.env[opt("token-env")] : undefined;
const repo = process.cwd();
const all = readdirSync(join(repo, "prisma/migrations"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const from = opt("from") || "0026_ludoteca_v2", to = opt("to") || all.at(-1);
const pending = all.filter((m) => m >= from && m <= to);

const split = (sql) => sql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?)*$/.test(s));
const rbSplit = (sql) => sql.split(/;\s*\n/).map((x) => x.replace(/^(--[^\n]*\n)+/gm, "").trim()).filter(Boolean);
const mig = (m, f) => readFileSync(join(repo, "prisma/migrations", m, f), "utf8");
const make = () => createClient({ url, authToken: token, intMode: "bigint" });
let c = make();
const ev = { startedAt: new Date().toISOString(), server: null, foreignKeysDefault: null, pending, perMigration: [], rollbackSteps: [], interruption: [], reapply: null };
let failures = 0;
const check = (ok, msg) => { console.log(`  ${ok ? "✓" : "✗"} ${msg}`); if (!ok) failures++; return ok; };
const save = () => { if (opt("out")) writeFileSync(opt("out"), JSON.stringify(ev, null, 2)); };

async function applyMig(cl, name, { inject = false } = {}) {
  const sql = mig(name, "migration.sql");
  const st = split(sql);
  if (inject) st.splice(Math.floor(st.length * 0.75), 0, `INSERT INTO "TablaQueNoExiste" ("x") VALUES (1)`);
  await cl.batch([...st.map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [name, createHash("sha256").update(sql).digest("hex")] }], "write");
  return st.length;
}
async function state(cl) {
  const tx = await cl.transaction("read");
  const objs = await readSchemaObjects(tx); const fp = await fingerprintAll(tx); delete fp["_app_migrations"];
  const applied = (await tx.execute("SELECT name FROM _app_migrations ORDER BY name")).rows.map((r) => String(r.name));
  const integrity = String((await tx.execute("PRAGMA integrity_check")).rows[0][0]); const fk = (await tx.execute("PRAGMA foreign_key_check")).rows.length;
  tx.close();
  return { objs, digest: schemaDigest(objs), fp, applied, tables: Object.keys(fp).sort(), integrity, fk };
}
const dataDiff = (a, b, only) => (only ?? Object.keys(a.fp)).filter((t) => !b.fp[t] || a.fp[t].rows !== b.fp[t].rows || a.fp[t].sha256 !== b.fp[t].sha256);
const equal = (a, b) => a.digest === b.digest && a.applied.join() === b.applied.join() && a.tables.join() === b.tables.join() && !dataDiff(a, b).length && !dataDiff(b, a).length;
const objKey = (o) => `${o.type}:${o.name}`;

// ── 0) estado de partida
const ver = await fetch(`${url.replace(/^ws/, "http")}/version`).then((r) => r.text()).catch(() => "desconocido");
ev.server = ver.trim().slice(0, 80); ev.foreignKeysDefault = Number((await c.execute("PRAGMA foreign_keys")).rows[0][0]);
console.log(`Servidor: ${ev.server} · claves foráneas impuestas por defecto: ${ev.foreignKeysDefault === 1 ? "SÍ" : "NO"}`);
const base = await state(c);
check(base.applied.length === all.filter((m) => m < from).length && base.integrity === "ok" && base.fk === 0, `base de partida: ${base.tables.length} tablas, ${base.applied.length} migraciones, integrity=${base.integrity}, claves foráneas rotas=${base.fk}`);
if (base.applied.length !== all.filter((m) => m < from).length) { console.error("La base no está en el estado de producción esperado. Abortado."); process.exit(1); }
await c.execute("CREATE TABLE IF NOT EXISTS _probe_writes (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT)");   // tabla temporal para medir bloqueos de escritura concurrente

// ── 1) por migración
const pres = {};
for (const m of pending) {
  const pre = await state(c); pres[m] = pre;
  let threw = false; try { await applyMig(c, m, { inject: true }); } catch { threw = true; }
  const afterFail = await state(c);
  const failOk = threw && equal(pre, afterFail);
  // aplicación con escrituras concurrentes desde otro cliente
  const w = make(); let ok = 0, errs = 0, maxMs = 0, stop = false;
  const writer = (async () => { while (!stop) { const t = performance.now(); try { await w.execute({ sql: "INSERT INTO _probe_writes (at) VALUES (?)", args: [new Date().toISOString()] }); ok++; } catch { errs++; } maxMs = Math.max(maxMs, performance.now() - t); await new Promise((r) => setTimeout(r, 5)); } })();
  await new Promise((r) => setTimeout(r, 60));
  const t0 = performance.now(); const n = await applyMig(c, m); const ms = Math.round(performance.now() - t0);
  await new Promise((r) => setTimeout(r, 60)); stop = true; await writer; w.close();
  const post = await state(c);
  const preT = new Set(pre.tables), newT = post.tables.filter((x) => !preT.has(x));
  const changed = dataDiff(pre, post, pre.tables).filter((t) => t !== "_probe_writes");
  const redef = pre.objs.filter((o) => o.type === "table" && o.name !== "_probe_writes").filter((o) => post.objs.find((y) => objKey(y) === objKey(o))?.sql !== o.sql).map((o) => o.name).filter((x) => base.tables.includes(x));
  const newRows = newT.reduce((s, x) => s + post.fp[x].rows, 0);
  ev.perMigration.push({ migration: m, statements: n, applyMs: ms, newTables: newT.length, failureInjection: { error: threw, stateRestored: failOk }, concurrentWrites: { ok, errors: errs, maxLatencyMs: Math.round(maxMs) }, productionTablesChanged: [...changed, ...redef], integrity: post.integrity, fk: post.fk });
  console.log(`- ${m}: ${n} sentencias en ${ms} ms (red incluida) · escrituras concurrentes: ${ok} ok, ${errs} con error, latencia máx. ${Math.round(maxMs)} ms`);
  check(failOk, "fallo inyectado al 75 %: error y base idéntica al estado previo");
  check(!changed.length && !redef.length && newRows === 0, `tablas previas intactas y ${newT.length} nuevas vacías`);
  check(post.integrity === "ok" && post.fk === 0 && post.applied.includes(m), `integrity=${post.integrity}, claves foráneas rotas=${post.fk}, registrada`);
  check(errs === 0, "ninguna escritura concurrente falló durante la migración");
}
await c.execute("DROP TABLE _probe_writes");                          // la tabla de sondeo no forma parte del esquema que se compara
const finalState = await state(c); ev.finalDigest = finalState.digest.slice(0, 16);

// ── 2) reversión escalonada
console.log("  -- reversión escalonada --");
for (const m of [...pending].reverse()) {
  await c.batch(rbSplit(mig(m, "rollback.sql")).map((s) => ({ sql: s })), "write");
  const st = await state(c); const prev = { ...pres[m], tables: pres[m].tables.filter((t) => t !== "_probe_writes"), fp: Object.fromEntries(Object.entries(pres[m].fp).filter(([t]) => t !== "_probe_writes")), objs: pres[m].objs.filter((o) => o.name !== "_probe_writes") };
  const same = st.tables.join() === prev.tables.join() && st.applied.join() === prev.applied.join() && !dataDiff(prev, st).length && st.integrity === "ok" && st.fk === 0 && schemaDigest(st.objs) === schemaDigest(prev.objs);
  ev.rollbackSteps.push({ migration: m, restoredPreviousState: same });
  check(same, `revertir ${m} restaura exactamente el estado previo`);
}

// ── 3) interrupción del cliente a mitad de un lote (todo o nada)
console.log("  -- interrupción a mitad de un lote --");
const target = pending[0];
for (const delay of [500, 1500]) {
  const before = await state(c);
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { createClient } from "@libsql/client"; import { readFileSync } from "node:fs"; import { createHash } from "node:crypto";
    const c = createClient({ url: ${JSON.stringify(url)}, authToken: process.env.__T });
    const sql = readFileSync(${JSON.stringify(join(repo, "prisma/migrations", target, "migration.sql"))}, "utf8");
    const st = sql.split(/;\\s*\\n/).map((s) => s.trim()).filter((s) => s && !/^(--[^\\n]*\\n?)*$/.test(s));
    st.push("WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x < 40000000) SELECT count(*) FROM c");
    await c.batch([...st.map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [${JSON.stringify(target)}, createHash("sha256").update(sql).digest("hex")] }], "write");
  `], { cwd: repo, env: { ...process.env, __T: token ?? "" }, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, delay)); child.kill("SIGKILL");
  await new Promise((r) => setTimeout(r, 6000));                       // el servidor termina o descarta la transacción
  const after = await state(c);
  const registered = after.applied.includes(target), tablesPresent = after.tables.length > before.tables.length;
  const consistent = registered === tablesPresent && after.integrity === "ok" && after.fk === 0 && (registered ? true : equal(before, after));
  ev.interruption.push({ killedAfterMs: delay, outcome: registered ? "el servidor COMPLETÓ el lote (migración aplicada y registrada)" : "el servidor DESCARTÓ el lote (nada aplicado)", consistent });
  check(consistent, `cliente interrumpido a los ${delay} ms: ${registered ? "el servidor completó el lote (aplicada y registrada)" : "el servidor descartó el lote (no quedó nada a medias)"}; estado coherente`);
  if (registered) { await c.batch(rbSplit(mig(target, "rollback.sql")).map((s) => ({ sql: s })), "write"); }
}
const rb = await state(c); check(equal(base, rb) || (rb.tables.join() === base.tables.join() && !dataDiff(base, rb).length && rb.applied.join() === base.applied.join()), "tras las interrupciones y su limpieza, la base vuelve al estado de producción de partida");

// ── 4) reaplicación final
for (const m of pending) await applyMig(c, m);
const again = await state(c);
ev.reapply = { sameSchemaAsFirstApplication: again.digest === finalState.digest, integrity: again.integrity, fk: again.fk, applied: again.applied.length };
check(again.digest === finalState.digest && again.integrity === "ok" && again.fk === 0, `reaplicadas todas: esquema idéntico al de la primera aplicación, ${again.applied.length} migraciones registradas`);
ev.failures = failures; ev.finishedAt = new Date().toISOString(); save();
console.log(failures ? `\nFALLÓ: ${failures} comprobación(es).` : "\nTODO CORRECTO por el protocolo remoto del servidor libSQL.");
c.close(); process.exit(failures ? 1 : 0);
