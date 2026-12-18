// Ensayo MIGRACIÓN POR MIGRACIÓN sobre una copia local anonimizada (nunca sobre producción). Complementa a rehearse-migration.mjs, que ensaya el conjunto.
// Uso: node scripts/rehearse-matrix.mjs <directorio_de_trabajo_con_original.db> [--from=0026_ludoteca_v2] [--to=0034_account_move_hardening]
//   <directorio>/original.db = copia anonimizada en el estado de producción (la deja rehearse-migration.mjs).
// Para CADA migración y para cada modo de claves foráneas (OFF = caso adverso, desactivadas explícitamente; ON = el valor POR DEFECTO de Turso, del servidor libSQL y de file:):
//   1) un fallo inyectado al 75 % la revierte por completo (datos, esquema y registro idénticos al estado previo);
//   2) se aplica y se comprueba que no cambió ninguna fila ni definición de tabla anterior, qué tablas nuevas trae (vacías), integridad y claves foráneas;
//   3) tras aplicarlas todas, la reversión ESCALONADA (de la última a la primera) deja tras cada paso exactamente el estado previo a esa migración;
//   4) reaplicar todo reproduce el esquema final.
// Además: fallo a mitad de la cadena con el script real db-migrate.mjs (las anteriores quedan aplicadas, se retoma al corregir) y filas sintéticas en las tablas
// que la copia anonimizada no trae (credenciales y seguridad), para que también cuenten en las huellas.
// Escribe matriz-ensayo.json y deja stage-<migración>.db en el directorio. No imprime filas ni valores.
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fingerprintAll, readSchemaObjects, schemaDigest } from "./backup-lib.mjs";

const [workArg, ...rest] = process.argv.slice(2);
if (!workArg) { console.error("Uso: node scripts/rehearse-matrix.mjs <directorio_con_original.db> [--from=NNNN_x] [--to=NNNN_y]"); process.exit(1); }
if (process.env.TURSO_DATABASE_URL) { console.error("Ejecuta este script SIN TURSO_DATABASE_URL en el entorno."); process.exit(1); }
const repo = process.cwd(), work = resolve(workArg);
const opt = (k) => (rest.find((a) => a.startsWith(`--${k}=`)) ?? "").slice(k.length + 3);
const all = readdirSync(join(repo, "prisma/migrations"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const from = opt("from") || "0026_ludoteca_v2", to = opt("to") || all.at(-1);
const pending = all.filter((m) => m >= from && m <= to);
if (!existsSync(join(work, "original.db"))) { console.error("Falta original.db en el directorio de trabajo."); process.exit(1); }

const split = (sql) => sql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?)*$/.test(s));
const rbSplit = (sql) => sql.split(/;\s*\n/).map((x) => x.replace(/^(--[^\n]*\n)+/gm, "").trim()).filter(Boolean);
const open = (f) => createClient({ url: `file:${f}`, intMode: "bigint" });
const evidence = { startedAt: new Date().toISOString(), from, to, pending, modes: {}, chainFailure: null, seeded: [], unseeded: [] };
let failures = 0;
const check = (ok, msg) => { console.log(`  ${ok ? "✓" : "✗"} ${msg}`); if (!ok) failures++; return ok; };
const save = () => writeFileSync(join(work, "matriz-ensayo.json"), JSON.stringify(evidence, null, 2));

async function setFk(c, on) { await c.execute(`PRAGMA foreign_keys = ${on ? "ON" : "OFF"}`); return Number((await c.execute("PRAGMA foreign_keys")).rows[0][0]) === (on ? 1 : 0); }
async function applyMig(c, name, { inject = false } = {}) {
  const sql = readFileSync(join(repo, "prisma/migrations", name, "migration.sql"), "utf8");
  const st = split(sql);
  if (inject) st.splice(Math.floor(st.length * 0.75), 0, `INSERT INTO "TablaQueNoExiste" ("x") VALUES (1)`);
  await c.batch([...st.map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [name, createHash("sha256").update(sql).digest("hex")] }], "write");
  return st.length - (inject ? 1 : 0);
}
const rollbackMig = (c, name) => c.batch(rbSplit(readFileSync(join(repo, "prisma/migrations", name, "rollback.sql"), "utf8")).map((s) => ({ sql: s })), "write");
async function state(c) {
  const objs = await readSchemaObjects(c);
  const fp = await fingerprintAll(c); delete fp["_app_migrations"];
  const applied = (await c.execute("SELECT name FROM _app_migrations ORDER BY name")).rows.map((r) => String(r.name));
  return { objs, digest: schemaDigest(objs), fp, applied, tables: Object.keys(fp).sort(), integrity: String((await c.execute("PRAGMA integrity_check")).rows[0][0]), fk: (await c.execute("PRAGMA foreign_key_check")).rows.length };
}
const objKey = (o) => `${o.type}:${o.name}`;
const dataDiff = (a, b, only) => (only ?? Object.keys(a.fp)).filter((t) => !b.fp[t] || a.fp[t].rows !== b.fp[t].rows || a.fp[t].sha256 !== b.fp[t].sha256);
const equalState = (a, b) => a.digest === b.digest && a.applied.join() === b.applied.join() && JSON.stringify(a.tables) === JSON.stringify(b.tables) && dataDiff(a, b).length === 0 && dataDiff(b, a).length === 0;
const diffObjects = (pre, post) => {
  const A = new Map(pre.objs.map((o) => [objKey(o), o.sql])), B = new Map(post.objs.map((o) => [objKey(o), o.sql]));
  return { added: [...B.keys()].filter((k) => !A.has(k)), removed: [...A.keys()].filter((k) => !B.has(k)), changed: [...B.keys()].filter((k) => A.has(k) && A.get(k) !== B.get(k)) };
};

async function seedSynthetic(c) {
  await setFk(c, false);
  const tenant = String((await c.execute(`SELECT id FROM "Tenant" LIMIT 1`)).rows[0]?.id ?? "t-syn"), user = String((await c.execute(`SELECT id FROM "User" LIMIT 1`)).rows[0]?.id ?? "u-syn");
  const seeded = [], unseeded = [];
  for (const t of ["WhatsAppConfig", "SunatConfig", "ParentAccessCode", "ParentAuthEvent", "LoginAttempt", "PaymentEvent", "UserInvite"]) {
    const cols = (await c.execute(`PRAGMA table_info("${t}")`)).rows; if (!cols.length) continue;
    const row = {};
    for (const col of cols) {
      const n = String(col.name), ty = String(col.type).toUpperCase();
      if (col.dflt_value !== null && !(Number(col.pk) && ty.includes("TEXT"))) continue;
      if (n === "tenantId") row[n] = tenant; else if (/UserId$|ById$/.test(n)) row[n] = user; else if (/email/i.test(n)) row[n] = "sintetico@example.test";
      else if (ty.includes("INT") || ty.includes("BOOL")) row[n] = 1; else if (ty.includes("DATE") || ty.includes("TIME")) row[n] = new Date().toISOString();
      else if (ty.includes("REAL") || ty.includes("DOUBLE") || ty.includes("NUM") || ty.includes("DEC")) row[n] = 1.5; else if (ty.includes("JSON")) row[n] = "{}"; else row[n] = `sintetico-${t}-${n}`;
    }
    // claves foráneas: se apunta a una fila real de la tabla referenciada; si esa tabla está vacía, no se siembra (no se deja nada colgando)
    let skip = false;
    for (const fk of (await c.execute(`PRAGMA foreign_key_list("${t}")`)).rows) {
      const ref = (await c.execute(`SELECT "${fk.to}" AS v FROM "${fk.table}" LIMIT 1`)).rows[0];
      if (!ref) { skip = true; break; }
      row[String(fk.from)] = ref.v;
    }
    if (skip) { unseeded.push(t); continue; }
    try { const k = Object.keys(row); await c.execute({ sql: `INSERT INTO "${t}" (${k.map((x) => `"${x}"`).join(",")}) VALUES (${k.map(() => "?").join(",")})`, args: k.map((x) => row[x]) }); seeded.push(t); } catch { unseeded.push(t); }
  }
  return { seeded, unseeded };
}

for (const fkOn of [false, true]) {
  const mode = fkOn ? "FK_ON" : "FK_OFF"; console.log(`\n== Modo ${mode} (claves foráneas ${fkOn ? "activadas" : "desactivadas"}) ==`);
  const res = { mode, perMigration: [], rollbackSteps: [], reapply: null };
  const file = join(work, `matrix-${mode}.db`), tmp = join(work, `tmp-${mode}.db`);
  cpSync(join(work, "original.db"), file);
  let c = open(file);
  const s = await seedSynthetic(c); evidence.seeded = s.seeded; evidence.unseeded = s.unseeded;
  check(await setFk(c, fkOn), `modo de claves foráneas aplicado a la conexión`);
  const base = await state(c);
  res.base = { tables: base.tables.length, rows: Object.values(base.fp).reduce((n, t) => n + t.rows, 0), integrity: base.integrity, fk: base.fk, applied: base.applied.length, objects: base.objs.length };
  console.log(`  base: ${res.base.tables} tablas, ${res.base.rows} filas (incluye filas sintéticas en ${s.seeded.length} tablas de credenciales/seguridad), ${res.base.applied} migraciones, integrity=${base.integrity}`);
  check(base.integrity === "ok" && base.fk === 0, "la copia de partida está íntegra");
  const pres = {}; let last = base;
  for (const m of pending) {
    const pre = await state(c); pres[m] = pre;
    // 1) fallo inyectado al 75 % sobre una copia de ESTE estado
    c.close(); cpSync(file, tmp);
    const t = open(tmp); await setFk(t, fkOn);
    let threw = false; try { await applyMig(t, m, { inject: true }); } catch { threw = true; }
    const afterFail = await state(t); t.close(); rmSync(tmp, { force: true });
    const failOk = threw && equalState(pre, afterFail);
    // 2) aplicación real
    c = open(file); await setFk(c, fkOn);
    const t0 = Date.now(); const n = await applyMig(c, m); const ms = Date.now() - t0;
    const post = await state(c); last = post;
    const preTables = new Set(pre.tables), newTables = post.tables.filter((x) => !preTables.has(x));
    const changed = dataDiff(pre, post, pre.tables), objs = diffObjects(pre, post);
    const newRows = newTables.reduce((acc, x) => acc + post.fp[x].rows, 0);
    const redefined = pre.objs.filter((o) => o.type === "table").filter((o) => post.objs.find((y) => objKey(y) === objKey(o))?.sql !== o.sql).map((o) => o.name);
    const defChanged = redefined.filter((x) => base.tables.includes(x));             // tablas de PRODUCCIÓN con otra definición (no debe haber)
    const chainRedefined = redefined.filter((x) => !base.tables.includes(x));       // tablas creadas por una migración anterior de la cadena (0032 → MenuProduct)
    c.close(); cpSync(file, join(work, `stage-${m}.db`)); c = open(file); await setFk(c, fkOn);
    res.perMigration.push({ migration: m, statements: n, ms, newTables: newTables.length, newTableNames: newTables, newRows, existingTablesWithDataChanges: changed, existingTableDefinitionsChanged: defChanged, chainTablesRedefined: chainRedefined, objectsAdded: objs.added.length, objectsRemoved: objs.removed, objectsReplaced: objs.changed, integrity: post.integrity, fk: post.fk, failureInjection: { error: threw, stateRestored: failOk } });
    console.log(`- ${m}: ${n} sentencias, ${ms} ms, ${newTables.length} tablas nuevas, ${objs.added.length} objetos nuevos${objs.removed.length || objs.changed.length ? `; reemplazados: ${[...objs.removed, ...objs.changed].join(", ")}` : ""}`);
    check(failOk, "fallo inyectado al 75 %: da error y la base queda idéntica al estado previo (datos, esquema y registro)");
    check(changed.length === 0 && defChanged.length === 0, `tablas anteriores intactas (filas y definición)${changed.length + defChanged.length ? `: CAMBIARON ${[...changed, ...defChanged].join(", ")}` : `: ${pre.tables.length} tablas sin cambio`}${chainRedefined.length ? `; redefinida(s) una o más tablas creadas por una migración anterior de la cadena: ${chainRedefined.join(", ")}` : ""}`);
    check(newRows === 0, `tablas nuevas vacías (${newTables.length})`);
    check(post.integrity === "ok" && post.fk === 0, `integrity_check=${post.integrity}, claves foráneas rotas=${post.fk}`);
    check(post.applied.includes(m) && post.applied.length === pre.applied.length + 1, "registrada en _app_migrations");
  }
  const finalState = last; res.final = { tables: finalState.tables.length, objects: finalState.objs.length, applied: finalState.applied.length, digest: finalState.digest.slice(0, 16) };
  // 3) reversión escalonada
  console.log("  -- reversión escalonada --");
  for (const m of [...pending].reverse()) {
    await rollbackMig(c, m); const st = await state(c);
    const ok = equalState(pres[m], st) && st.integrity === "ok" && st.fk === 0;
    res.rollbackSteps.push({ migration: m, restoredPreviousState: ok, tablesLeft: st.tables.length });
    check(ok, `revertir ${m} deja exactamente el estado previo a ella (${st.tables.length} tablas, esquema, datos y registro idénticos)`);
  }
  check(equalState(base, await state(c)), "tras revertir todas, la base es idéntica a la de producción de partida");
  // 4) reaplicación
  for (const m of pending) await applyMig(c, m);
  const again = await state(c);
  res.reapply = { sameSchemaAsFirstApplication: again.digest === finalState.digest, sameData: dataDiff(finalState, again).length === 0, integrity: again.integrity, fk: again.fk };
  check(again.digest === finalState.digest && dataDiff(finalState, again).length === 0 && again.integrity === "ok" && again.fk === 0, "reaplicar todas reproduce el esquema final y no altera datos");
  c.close(); rmSync(file, { force: true });
  evidence.modes[mode] = res; save();
}

// Fallo a mitad de la CADENA con el script real: las anteriores quedan aplicadas y al corregir se retoma
{
  console.log("\n== Fallo a mitad de la cadena con scripts/db-migrate.mjs ==");
  const target = pending.includes("0030_workshops") ? "0030_workshops" : pending[Math.floor(pending.length / 2)];
  const mkDir = (label, breakTarget) => {
    const d = join(work, label); rmSync(d, { recursive: true, force: true }); mkdirSync(join(d, "prisma"), { recursive: true });
    for (const m of all.filter((x) => x <= to)) cpSync(join(repo, "prisma/migrations", m), join(d, "prisma/migrations", m), { recursive: true });
    symlinkSync(join(repo, "node_modules"), join(d, "node_modules"));
    if (breakTarget) { const f = join(d, "prisma/migrations", breakTarget, "migration.sql"); const p = readFileSync(f, "utf8").split(/;\s*\n/); p.splice(Math.floor(p.length * 0.75), 0, `INSERT INTO "TablaQueNoExiste" ("x") VALUES (1)`); writeFileSync(f, p.join(";\n")); }
    return d;
  };
  const env = (f) => { const e = { ...process.env, TURSO_DATABASE_URL: `file:${f}` }; delete e.TURSO_AUTH_TOKEN; return e; };
  const f = join(work, "chain.db"); cpSync(join(work, "original.db"), f);
  const r1 = spawnSync("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: mkDir("chain-bad", target), env: env(f), encoding: "utf8" });
  const c1 = open(f); const s1 = await state(c1); c1.close();
  const idx = pending.indexOf(target), expectApplied = pending.slice(0, idx), expectMissing = pending.slice(idx);
  const okFail = r1.status !== 0 && expectApplied.every((m) => s1.applied.includes(m)) && expectMissing.every((m) => !s1.applied.includes(m)) && s1.integrity === "ok" && s1.fk === 0;
  const r2 = spawnSync("node", [join(repo, "scripts/db-migrate.mjs")], { cwd: mkDir("chain-good", null), env: env(f), encoding: "utf8" });
  const c2 = open(f); const s2 = await state(c2); c2.close();
  const okResume = r2.status === 0 && pending.every((m) => s2.applied.includes(m)) && s2.integrity === "ok" && s2.fk === 0;
  const finalDigestMatches = s2.digest.slice(0, 16) === evidence.modes.FK_OFF.final.digest;
  evidence.chainFailure = { failedAt: target, exitCode: r1.status, appliedBeforeFailure: expectApplied, notApplied: expectMissing, consistent: okFail, resumedOk: okResume && finalDigestMatches };
  check(okFail, `fallo en ${target}: el script se detiene con error (código ${r1.status}); quedan aplicadas ${expectApplied.length} anteriores (${expectApplied.join(", ") || "ninguna"}) y ninguna posterior; la base es íntegra`);
  check(okResume && finalDigestMatches, "al corregir y volver a ejecutar se retoma desde la que falló y el esquema final es idéntico al del ensayo");
  rmSync(f, { force: true }); rmSync(join(work, "chain-bad"), { recursive: true, force: true }); rmSync(join(work, "chain-good"), { recursive: true, force: true });
  save();
}

evidence.finishedAt = new Date().toISOString(); evidence.failures = failures; save();
console.log(failures ? `\nFALLÓ: ${failures} comprobación(es).` : "\nTODO CORRECTO: cada migración, por separado y en cadena, en ambos modos de claves foráneas.");
process.exit(failures ? 1 : 0);
