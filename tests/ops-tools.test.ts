import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Pruebas permanentes de las herramientas de la intervención (docs/HERRAMIENTAS_OPERATIVAS.md): prod-preflight, db-apply-guarded, db-rollback-check y db-rollback-guarded.
// Corren sobre bases de ARCHIVO temporales y un árbol temporal sin git (donde las herramientas solo admiten bases de pruebas). Nunca tocan una base real.
const REPO = resolve(".");
const SCRIPTS = join(REPO, "scripts");
const split = (sql: string) => sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const all = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const root = mkdtempSync(join(tmpdir(), "peques-ops-"));
const ANTES = all.filter((m) => m <= "0025_time_accounts");

/** Base en el estado de producción: migraciones 0001–0025 con sus checksums reales. */
async function baseDb(file: string) {
  const c = createClient({ url: `file:${file}` });
  await c.execute("CREATE TABLE _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  for (const m of ANTES) {
    const sql = readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8");
    await c.batch([...split(sql).map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [m, sha(sql)] }], "write");
  }
  c.close();
}
/** Árbol temporal (sin git) con las migraciones y el manifiesto; opcionalmente modificado. */
function tree(name: string, edit?: (dir: string) => void) {
  const dir = join(root, name); mkdirSync(join(dir, "docs/evidencia"), { recursive: true });
  cpSync("prisma", join(dir, "prisma"), { recursive: true }); cpSync("docs/evidencia/migraciones-esperadas.json", join(dir, "docs/evidencia/migraciones-esperadas.json"));
  symlinkSync(join(REPO, "node_modules"), join(dir, "node_modules"));
  edit?.(dir); return dir;
}
function run(cwd: string, script: string, args: string[], url: string, extra: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, TURSO_DATABASE_URL: url, ...extra }; delete env.TURSO_AUTH_TOKEN; delete env.CONFIRM_PRODUCTION_MIGRATION; delete env.CONFIRM_PRODUCTION_ROLLBACK;
  Object.assign(env, extra);
  const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { cwd, env, encoding: "utf8", timeout: 120_000 });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}
async function count(file: string, sql: string) { const c = createClient({ url: `file:${file}` }); const n = Number((await c.execute(sql)).rows[0]![0]); c.close(); return n; }
const applied = (f: string) => count(f, "SELECT COUNT(*) FROM _app_migrations");

describe("herramientas de la intervención (bases de archivo temporales)", () => {
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });
  let plain = "", T = "", urlOk = "";
  beforeAll(async () => { plain = join(root, "ok.db"); urlOk = `file:${plain}`; await baseDb(plain); T = tree("ok"); }, 120_000);

  it("simulacro: muestra las 8 migraciones y NO escribe nada", async () => {
    const r = run(T, "db-apply-guarded.mjs", [], urlOk);
    expect(r.code).toBe(0);
    expect((r.out.match(/se aplicaría/g) ?? []).length).toBe(9);
    expect(r.out).toContain("toca algo existente: DROP TRIGGER AccountLine_immutable");
    expect(await applied(plain)).toBe(25);
  });

  it("producción SIN la confirmación expresa: se niega antes de conectar (aplicar y revertir)", () => {
    const prod = "libsql://peque-sas-prod-ejemplo.turso.io";
    const a = run(T, "db-apply-guarded.mjs", ["--execute"], prod); expect(a.code).toBe(1); expect(a.out).toContain("CONFIRM_PRODUCTION_MIGRATION");
    const b = run(T, "db-rollback-guarded.mjs", ["--to=0026_ludoteca_v2", "--execute"], prod); expect(b.code).toBe(1); expect(b.out).toContain("CONFIRM_PRODUCTION_ROLLBACK");
    // y aunque se ponga la variable, sin git (commit desconocido) la aplicación a producción también se niega
    const c = run(T, "db-apply-guarded.mjs", ["--execute"], prod, { CONFIRM_PRODUCTION_MIGRATION: "APLICAR 0026-0034 desconoc" }); expect(c.code).toBe(1);
  });

  it("archivo alterado respecto del manifiesto aprobado: NO se aplica NINGUNA migración", async () => {
    const f = join(root, "t1.db"); await baseDb(f);
    const t = tree("tamper", (d) => writeFileSync(join(d, "prisma/migrations/0031_menu_qr/migration.sql"), readFileSync("prisma/migrations/0031_menu_qr/migration.sql", "utf8") + "\n-- alterado\n"));
    const r = run(t, "db-apply-guarded.mjs", ["--execute"], `file:${f}`);
    expect(r.code).toBe(2); expect(r.out).toContain("0031_menu_qr"); expect(r.out).toContain("no se aplica ninguna migración");
    expect(await applied(f)).toBe(25);
  });

  it("una migración falla a mitad de la cadena: se detiene (código 3), las anteriores quedan aplicadas y la base queda intacta", async () => {
    const f = join(root, "t2.db"); await baseDb(f);
    const t = tree("fail", (d) => {
      const file = join(d, "prisma/migrations/0030_workshops/migration.sql");
      const parts = readFileSync(file, "utf8").split(/;\s*\n/); parts.splice(Math.floor(parts.length * 0.75), 0, `INSERT INTO "TablaQueNoExiste" ("x") VALUES (1)`);
      writeFileSync(file, parts.join(";\n"));
      const mf = join(d, "docs/evidencia/migraciones-esperadas.json"); const m = JSON.parse(readFileSync(mf, "utf8"));
      m.migraciones.find((x: { name: string }) => x.name === "0030_workshops").migrationSha256 = sha(readFileSync(file, "utf8")); writeFileSync(mf, JSON.stringify(m));
    });
    const r = run(t, "db-apply-guarded.mjs", ["--execute"], `file:${f}`);
    expect(r.code).toBe(3); expect(r.out).toContain("0030_workshops falló"); expect(r.out).toContain("INTACTO");
    expect(await applied(f)).toBe(25 + 4);                                                      // 0026–0029 aplicadas, nada más
    expect(await count(f, `SELECT COUNT(*) FROM sqlite_master WHERE name = 'Workshop'`)).toBe(0);
  });

  it("aplicación real: las 8 en orden con comprobaciones; idempotente; y la verificación posterior ve el esquema ensayado", async () => {
    const r = run(T, "db-apply-guarded.mjs", ["--execute"], urlOk);
    expect(r.code).toBe(0);
    expect((r.out.match(/✓ 00\d\d_/g) ?? []).length).toBe(9);
    expect(r.out).toContain("tablas previas intactas");
    expect(await applied(plain)).toBe(34);
    const again = run(T, "db-apply-guarded.mjs", ["--execute"], urlOk); expect(again.code).toBe(0);
    expect((again.out.match(/ya aplicada/g) ?? []).length).toBe(9);
    expect(await applied(plain)).toBe(34);
    // verificación posterior (el control de git puede fallar en este entorno; lo que se comprueba aquí es la base)
    const p = run(REPO, "prod-preflight.mjs", ["--phase=post", "--expect-commit=0000000"], urlOk);
    expect(p.out).toContain("✓ 34 migraciones registradas");
    expect(p.out).toContain("✓ huella del esquema = la ensayada");
    expect(p.out).toContain("✓ integrity_check=ok");
    expect(p.code).toBe(1);                                                                        // el commit «0000000» no es el real: el control de código SÍ detiene
    expect(p.out).toMatch(/✗ commit [0-9a-f]{7} ≠ el esperado/);
  });

  it("verificación PREVIA: reconoce el estado de producción (25 migraciones con checksum real, esquema conocido) y rechaza uno distinto", async () => {
    const f = join(root, "pre.db"); await baseDb(f);
    const ok = run(REPO, "prod-preflight.mjs", ["--phase=pre", "--expect-commit=0000000"], `file:${f}`);
    expect(ok.out).toContain("✓ 25 migraciones registradas; las 25 de producción coinciden con el checksum del repositorio");
    expect(ok.out).toContain("✓ ninguna de las migraciones nuevas está aplicada todavía");
    expect(ok.out).toContain("✓ huella del esquema = la de producción conocida");
    // una base con otra definición o un checksum distinto debe detener
    const c = createClient({ url: `file:${f}` }); await c.execute("UPDATE _app_migrations SET checksum = 'x' WHERE name = '0010_bot_handled'"); await c.execute("CREATE TABLE Intrusa (x)"); c.close();
    const bad = run(REPO, "prod-preflight.mjs", ["--phase=pre", "--expect-commit=0000000"], `file:${f}`);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/✗ 25 migraciones registradas; las 25 de producción coinciden/); expect(bad.out).toMatch(/✗ huella del esquema/); expect(bad.out).toMatch(/✗ 79 tablas|✗ 78 tablas/);
  });

  it("control de reversión y reversión guiada: con la base vacía revierte hasta el esquema de producción; con datos se NIEGA y no toca nada", async () => {
    // base totalmente migrada y vacía (la del test anterior ya lo está)
    const chk = run(T, "db-rollback-check.mjs", [], urlOk); expect(chk.code).toBe(0); expect(chk.out).toContain("REVERSIÓN DE ESQUEMA SEGURA");
    // con un cargo movido (AccountMove) y filas en una tabla nueva
    const f = join(root, "t3.db"); cpSync(plain, f);
    const c = createClient({ url: `file:${f}` });                                                // claves foráneas ACTIVADAS (por defecto): los datos de prueba son coherentes
    await c.execute(`INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES ('p','Plan','[]',5,0,'2026-01-01')`);
    await c.execute(`INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES ('t','T','t','ACTIVE','p','[]','2026-01-01','2026-01-01')`);
    await c.execute(`INSERT INTO "AccountMove" ("id","tenantId","lineId","fromAccountId","toAccountId","kind","userId") VALUES ('m','t','l','a','b','MERGE','u')`);
    await c.execute(`INSERT INTO "Workshop" ("id","tenantId","name","capacity","updatedAt") VALUES ('w','t','Arte',5,'2026-01-01')`); c.close();
    const bad = run(T, "db-rollback-check.mjs", [], `file:${f}`); expect(bad.code).toBe(1); expect(bad.out).toContain("REVERSIÓN DE ESQUEMA NO SEGURA"); expect(bad.out).toContain("AccountMove tiene 1");
    const g = run(T, "db-rollback-guarded.mjs", ["--to=0026_ludoteca_v2", "--execute"], `file:${f}`);
    expect(g.code).toBe(1); expect(g.out).toContain("NO SEGURO"); expect(g.out).toContain("no se revierte nada");
    expect(await applied(f)).toBe(34); expect(await count(f, `SELECT COUNT(*) FROM "Workshop"`)).toBe(1);
    // solo las posteriores vacías (0034, 0033, 0032) sí se pueden revertir aunque la 0028/0030 tengan datos
    const part = run(T, "db-rollback-guarded.mjs", ["--to=0032_menu_templates", "--execute"], `file:${f}`);
    expect(part.code).toBe(0); expect(await applied(f)).toBe(31);                                // 34 − (0034, 0033, 0032)
    // la completa sobre la base VACÍA: vuelve exactamente al esquema de producción
    const full = run(T, "db-rollback-guarded.mjs", ["--to=0026_ludoteca_v2", "--execute"], urlOk);
    expect(full.code).toBe(0); expect(full.out).toContain("IDÉNTICO al de producción anterior");
    expect(await applied(plain)).toBe(25);
    // y la verificación previa vuelve a reconocerla como producción
    expect(run(REPO, "prod-preflight.mjs", ["--phase=pre", "--expect-commit=0000000"], urlOk).out).toContain("✓ huella del esquema = la de producción conocida");
  }, 180_000);
});
