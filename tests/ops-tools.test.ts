import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// Pruebas permanentes de las herramientas de la intervención (docs/HERRAMIENTAS_OPERATIVAS.md): prod-preflight, db-apply-guarded, db-rollback-check y db-rollback-guarded.
// Corren sobre bases de ARCHIVO temporales y un árbol temporal sin git (donde las herramientas solo admiten bases de pruebas). Nunca tocan una base real.
// La base de partida es la del manifiesto vigente (la producción actual) y el lote, el que el manifiesto declara pendiente.
const REPO = resolve(".");
const SCRIPTS = join(REPO, "scripts");
const split = (sql: string) => sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const all = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const root = mkdtempSync(join(tmpdir(), "peques-ops-"));
const BASE = JSON.parse(readFileSync("docs/evidencia/migraciones-esperadas.json", "utf8")).base as { ultima: string; migraciones: number; tablas: number };
const ANTES = all.filter((m) => m <= BASE.ultima);
const NEW = ["FloorPlan", "DiningTableLayout", "TenantBranding"];

/** Base en el estado ACTUAL de producción (la base del manifiesto: 0001–0034) con sus checksums reales. */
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

describe("herramientas de la intervención (bases de archivo temporales; lote 0035 sobre la producción actual)", () => {
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });
  let plain = "", T = "", urlOk = "";
  beforeAll(async () => { plain = join(root, "ok.db"); urlOk = `file:${plain}`; await baseDb(plain); T = tree("ok"); }, 180_000);

  it("la base de prueba es la de producción: 34 migraciones", async () => {
    expect(ANTES.length).toBe(34); expect(BASE.migraciones).toBe(34);
    expect(await applied(plain)).toBe(34);
  });

  it("simulacro: muestra la 0035, no toca nada existente y NO escribe", async () => {
    const r = run(T, "db-apply-guarded.mjs", [], urlOk);
    expect(r.code).toBe(0);
    expect((r.out.match(/se aplicaría/g) ?? []).length).toBe(1);
    expect(r.out).toContain("0035_ux_comercial: se aplicaría (6 sentencias, 3 tablas nuevas)");
    expect(r.out).not.toContain("toca algo existente");
    expect(await applied(plain)).toBe(34);
  });

  it("producción SIN la confirmación expresa: se niega antes de conectar (aplicar y revertir); la frase incluye el lote", () => {
    const prod = "libsql://peque-sas-prod-ejemplo.turso.io";
    const a = run(T, "db-apply-guarded.mjs", ["--execute"], prod); expect(a.code).toBe(1); expect(a.out).toContain('CONFIRM_PRODUCTION_MIGRATION="APLICAR 0035-0035');
    const b = run(T, "db-rollback-guarded.mjs", ["--to=0035_ux_comercial", "--execute"], prod); expect(b.code).toBe(1); expect(b.out).toContain("CONFIRM_PRODUCTION_ROLLBACK");
    // la frase del lote anterior ya no sirve, y sin git (commit desconocido) la aplicación a producción también se niega
    expect(run(T, "db-apply-guarded.mjs", ["--execute"], prod, { CONFIRM_PRODUCTION_MIGRATION: "APLICAR 0026-0034 desconoc" }).code).toBe(1);
    expect(run(T, "db-apply-guarded.mjs", ["--execute"], prod, { CONFIRM_PRODUCTION_MIGRATION: "APLICAR 0035-0035 desconoc" }).code).toBe(1);
  });

  it("archivo alterado respecto del manifiesto aprobado: NO se aplica nada", async () => {
    const f = join(root, "t1.db"); await baseDb(f);
    const t = tree("tamper", (d) => writeFileSync(join(d, "prisma/migrations/0035_ux_comercial/migration.sql"), readFileSync("prisma/migrations/0035_ux_comercial/migration.sql", "utf8") + "\n-- alterado\n"));
    const r = run(t, "db-apply-guarded.mjs", ["--execute"], `file:${f}`);
    expect(r.code).toBe(2); expect(r.out).toContain("0035_ux_comercial"); expect(r.out).toContain("no se aplica ninguna migración");
    expect(await applied(f)).toBe(34);
  });

  it("la migración falla a mitad: se detiene (código 3) y la base queda INTACTA (el lote se revierte entero)", async () => {
    const f = join(root, "t2.db"); await baseDb(f);
    const t = tree("fail", (d) => {
      const file = join(d, "prisma/migrations/0035_ux_comercial/migration.sql");
      const parts = readFileSync(file, "utf8").split(/;\s*\n/); parts.splice(Math.floor(parts.length * 0.6), 0, `INSERT INTO "TablaQueNoExiste" ("x") VALUES (1)`);
      writeFileSync(file, parts.join(";\n"));
      const mf = join(d, "docs/evidencia/migraciones-esperadas.json"); const m = JSON.parse(readFileSync(mf, "utf8"));
      m.migraciones.find((x: { name: string }) => x.name === "0035_ux_comercial").migrationSha256 = sha(readFileSync(file, "utf8")); writeFileSync(mf, JSON.stringify(m));
    });
    const r = run(t, "db-apply-guarded.mjs", ["--execute"], `file:${f}`);
    expect(r.code).toBe(3); expect(r.out).toContain("0035_ux_comercial falló"); expect(r.out).toContain("INTACTO");
    expect(await applied(f)).toBe(34);
    expect(await count(f, `SELECT COUNT(*) FROM sqlite_master WHERE name IN ('FloorPlan','DiningTableLayout','TenantBranding')`)).toBe(0);
  });

  it("aplicación real: la 0035 con comprobaciones; idempotente; y la verificación posterior ve el esquema ensayado", async () => {
    const r = run(T, "db-apply-guarded.mjs", ["--execute"], urlOk);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/✓ 0035_ux_comercial: 6 sentencias en [\d.]+ s · 3 tablas nuevas vacías · tablas previas intactas/);
    expect(await applied(plain)).toBe(35);
    for (const t of NEW) expect(await count(plain, `SELECT COUNT(*) FROM sqlite_master WHERE name = '${t}'`), t).toBe(1);
    const again = run(T, "db-apply-guarded.mjs", ["--execute"], urlOk); expect(again.code).toBe(0);
    expect(again.out).toContain("= 0035_ux_comercial: ya aplicada, se salta");
    expect(await applied(plain)).toBe(35);
    const p = run(REPO, "prod-preflight.mjs", ["--phase=post", "--expect-commit=0000000"], urlOk);
    expect(p.out).toContain("✓ 35 migraciones registradas (35 esperadas)");
    expect(p.out).toContain("✓ las 3 tablas nuevas existen");
    expect(p.out).toContain("✓ 133 tablas");
    expect(p.out).toContain("✓ huella del esquema = la ensayada");
    expect(p.out).toContain("✓ integrity_check=ok");
    expect(p.code).toBe(1);                                                                        // el commit «0000000» no es el real: el control de código SÍ detiene
    expect(p.out).toMatch(/✗ commit [0-9a-f]{7} ≠ el esperado/);
  });

  it("verificación PREVIA: reconoce la producción actual (34 migraciones con checksum real, esquema conocido) y rechaza una distinta", async () => {
    const f = join(root, "pre.db"); await baseDb(f);
    const ok = run(REPO, "prod-preflight.mjs", ["--phase=pre", "--expect-commit=0000000"], `file:${f}`);
    expect(ok.out).toContain("✓ 34 migraciones registradas; las 34 de producción (hasta 0034_account_move_hardening) coinciden con el checksum del repositorio");
    expect(ok.out).toContain("✓ ninguna de las migraciones nuevas está aplicada todavía");
    expect(ok.out).toContain("✓ ninguna de las 3 tablas nuevas existe todavía");
    expect(ok.out).toContain("✓ 130 tablas");
    expect(ok.out).toContain("✓ huella del esquema = la de producción conocida");
    const c = createClient({ url: `file:${f}` }); await c.execute("UPDATE _app_migrations SET checksum = 'x' WHERE name = '0010_bot_handled'"); await c.execute("CREATE TABLE Intrusa (x)"); c.close();
    const bad = run(REPO, "prod-preflight.mjs", ["--phase=pre", "--expect-commit=0000000"], `file:${f}`);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/✗ 34 migraciones registradas; las 34 de producción/); expect(bad.out).toMatch(/✗ huella del esquema/); expect(bad.out).toMatch(/✗ 131 tablas/);
  });

  it("control de reversión y reversión guiada: vacía revierte al esquema de producción actual; con datos se NIEGA y no toca nada", async () => {
    const chk = run(T, "db-rollback-check.mjs", [], urlOk); expect(chk.code).toBe(0); expect(chk.out).toContain("REVERSIÓN DE ESQUEMA SEGURA");
    const f = join(root, "t3.db"); cpSync(plain, f);
    const c = createClient({ url: `file:${f}` });                                                // claves foráneas ACTIVADAS (por defecto): los datos de prueba son coherentes
    await c.execute(`INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES ('p','Plan','[]',5,0,'2026-01-01')`);
    await c.execute(`INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES ('t','T','t','ACTIVE','p','[]','2026-01-01','2026-01-01')`);
    await c.execute(`INSERT INTO "FloorPlan" ("id","tenantId","updatedAt") VALUES ('f','t','2026-01-01')`); c.close();
    const bad = run(T, "db-rollback-check.mjs", [], `file:${f}`); expect(bad.code).toBe(1); expect(bad.out).toContain("REVERSIÓN DE ESQUEMA NO SEGURA"); expect(bad.out).toContain("0035_ux_comercial: 1 fila(s) se perderían (FloorPlan: 1)");
    const g = run(T, "db-rollback-guarded.mjs", ["--to=0035_ux_comercial", "--execute"], `file:${f}`);
    expect(g.code).toBe(1); expect(g.out).toContain("NO SEGURO"); expect(g.out).toContain("no se revierte nada");
    expect(await applied(f)).toBe(35); expect(await count(f, `SELECT COUNT(*) FROM "FloorPlan"`)).toBe(1);
    // la completa sobre la base VACÍA: vuelve exactamente al esquema de producción actual
    const full = run(T, "db-rollback-guarded.mjs", ["--to=0035_ux_comercial", "--execute"], urlOk);
    expect(full.code).toBe(0); expect(full.out).toContain("IDÉNTICO al de producción anterior");
    expect(await applied(plain)).toBe(34);
    expect(run(REPO, "prod-preflight.mjs", ["--phase=pre", "--expect-commit=0000000"], urlOk).out).toContain("✓ huella del esquema = la de producción conocida");
  }, 180_000);
});
