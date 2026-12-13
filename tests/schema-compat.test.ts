import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXPECTED_MIGRATIONS } from "@/lib/db/expected-migrations";

// Reproduce PRODUCCIÓN tras un despliegue sin migrar: una base con SOLO las migraciones hasta la 0017 y el código nuevo (0018 ampliaciones,
// 0019 módulos, 0020 sesiones de soporte). Nada del camino normal puede romperse, y todo debe activarse solo cuando se aplican.
const dir = mkdtempSync(join(tmpdir(), "peques-legacy-"));
const url = `file:${join(dir, "legacy.db")}`;
const migDirs = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const statements = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8").split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));
const raw = createClient({ url });
let T = "", SA = "", owner = "", sessionId = "";

async function applyMigrations(names: string[]) {
  for (const n of names) {
    await raw.batch([...statements(n).map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [n, "test"] }], "write");
  }
}
const now = new Date().toISOString();
const CHECK_IN = new Date(Date.now() - 3600_000);
const AT_45 = new Date(CHECK_IN.getTime() + 45 * 60_000);   // instante fijo: el cobro redondea hacia arriba el minuto en curso

describe("la lista de migraciones esperadas coincide con la carpeta", () => {
  it("EXPECTED_MIGRATIONS = prisma/migrations (si añades una migración, actualiza lib/db/expected-migrations.ts)", () => {
    expect([...EXPECTED_MIGRATIONS]).toEqual(migDirs);
  });
});

describe("código nuevo sobre una base SIN las migraciones 0018, 0019, 0020 y 0021", () => {
  beforeAll(async () => {
    process.env.TURSO_DATABASE_URL = url; delete process.env.TURSO_AUTH_TOKEN;
    process.env.AUTH_SECRET = process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32 ? process.env.AUTH_SECRET : "x".repeat(40);
    await raw.execute("CREATE TABLE IF NOT EXISTS _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    await applyMigrations(migDirs.filter((m) => m < "0018"));
    T = "t-legacy"; SA = "sa-legacy"; owner = "own-legacy"; sessionId = "s-legacy";
    await raw.execute({ sql: `INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES ('p1','Plan viejo',?,5,9900,?)`, args: [JSON.stringify(["PLAYGROUND", "DAYCARE"]), now] });
    await raw.execute({ sql: `INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [T, "Cliente viejo", "ludoteca", "ACTIVE", "p1", JSON.stringify(["PLAYGROUND", "DAYCARE"]), now, now] });
    const u = (id: string, tenant: string | null, role: string) => raw.execute({ sql: `INSERT INTO "User" ("id","tenantId","email","name","passwordHash","role","mustChangePassword","isActive","failedLogins","sessionVersion","createdAt","updatedAt") VALUES (?,?,?,?,?,?,0,1,0,0,?,?)`, args: [id, tenant, `${id}@example.test`, id, "x", role, now, now] });
    await u(SA, null, "SUPERADMIN"); await u(owner, T, "OWNER");
    await raw.execute({ sql: `INSERT INTO "PlaygroundRate" ("id","tenantId","name","minutes","priceCents","extraMinuteCents") VALUES ('r1',?, '30 min',30,1000,40)`, args: [T] });
    await raw.execute({ sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES ('c1',?, 'Niño',?)`, args: [T, now] });
    await raw.execute({ sql: `INSERT INTO "PlaygroundSession" ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById") VALUES (?,?,'c1','r1','1','OPEN',?,30,1000,40,?)`, args: [sessionId, T, CHECK_IN.toISOString(), owner] });
  });
  afterAll(() => { raw.close(); rmSync(dir, { recursive: true, force: true }); });

  it("detecta el atraso: las tablas nuevas no existen y faltan exactamente 0018, 0019, 0020 y 0021", async () => {
    const { tableExists, schemaStatus, migrationApplied, __resetSchemaCache } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await tableExists("LoginAttempt")).toBe(true);
    expect(await tableExists("Impersonation")).toBe(false);
    expect(await tableExists("ImpersonationEvent")).toBe(false);
    expect(await tableExists("PlaygroundExtension")).toBe(false);
    expect(await migrationApplied("0019_modules")).toBe(false);
    expect(await migrationApplied("0017_onboarding")).toBe(true);
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0018_playground_extension", "0019_modules", "0020_impersonation", "0021_automations"], expected: 21, applied: 17 });
  });

  it("iniciar y cerrar sesión del SuperAdmin ya no depende de la tabla de sesiones de soporte (causa del error en producción)", async () => {
    const { endAllForSuperAdmin, startImpersonation, readImpersonation } = await import("@/lib/auth/impersonation");
    await expect(endAllForSuperAdmin(SA, "SESSION_ENDED")).resolves.toBeUndefined();     // antes: «no such table: Impersonation»
    await expect(startImpersonation({ superAdminId: SA, tenantId: T, userId: owner, reason: "motivo suficientemente largo", minutes: 30, mode: "READONLY" })).rejects.toThrow(/falta aplicar la migración 0020/);
    expect(typeof readImpersonation).toBe("function");
  });

  it("la ficha del cliente y la lista de sesiones de soporte funcionan (vacías) y no consultan tablas inexistentes", async () => {
    const { listSupportSessions } = await import("@/lib/superadmin/support");
    expect(await listSupportSessions(SA, T)).toEqual([]);
    const { listClients } = await import("@/lib/superadmin/clients");
    expect((await listClients(SA, {})).rows.map((r) => r.name)).toEqual(["Cliente viejo"]);
    const { getTenantDetail } = await import("@/lib/superadmin/service");
    expect((await getTenantDetail(SA, T))?.tenant.name).toBe("Cliente viejo");
  });

  it("el COBRO de ludoteca y la pantalla en vivo funcionan sin la tabla de ampliaciones (camino de todos los clientes)", async () => {
    const { quotePlayground } = await import("@/lib/billing/service");
    const q = await quotePlayground(T, sessionId, AT_45);
    expect(q.totalCents).toBe(1000 + 15 * 40);                                      // 45 min con 30 contratados: 15 de exceso
    expect(q.items[0]!.description).toBe("Tarifa 30 min");                          // sin «incluye ampliados»
    const { extendedMinutesFor, extendedMinutesOpenSessions } = await import("@/lib/playground/extension-read");
    expect(await extendedMinutesFor(T, sessionId)).toBe(0);
    expect((await extendedMinutesOpenSessions(T)).size).toBe(0);
    const { extendSession } = await import("@/lib/playground/extend");
    await expect(extendSession({ tenantId: T, userId: owner, sessionId, rateId: "r1", idempotencyKey: "k-legacy-0001" })).rejects.toThrow(/falta aplicar la migración 0018/);
    expect(await raw.execute({ sql: `SELECT contractedMinutes FROM "PlaygroundSession" WHERE id = ?`, args: [sessionId] }).then((r) => Number(r.rows[0]!.contractedMinutes))).toBe(30);   // no cambió nada
  });

  it("sin la 0019, los clientes actuales conservan lo que ya usaban (reservas, inventario, gastos…) en lugar de quedar bloqueados", async () => {
    const { ensureSchemaFlags } = await import("@/lib/db/schema");
    const { tenantHasModule, isLegacyModulesMode, moduleSet } = await import("@/lib/plans/modules");
    await ensureSchemaFlags();
    expect(isLegacyModulesMode()).toBe(true);
    const mods = ["PLAYGROUND", "DAYCARE"];
    for (const k of ["RESERVATIONS", "INVENTORY", "EXPENSES", "MARKETING", "PARENT_PORTAL", "STAFF", "TEACHER_BOARD", "SUBSCRIPTIONS", "REPORTS"] as const) expect(tenantHasModule(mods, k), k).toBe(true);
    for (const k of ["SUNAT", "WHATSAPP", "AUTOMATIONS"] as const) expect(tenantHasModule(mods, k), k).toBe(false);          // lo que nunca tuvieron, no se regala
    expect(tenantHasModule(["PLAYGROUND"], "TEACHER_BOARD")).toBe(false);                                                    // Pizarra y Mensualidades siguen atadas a Guardería
    expect(moduleSet("basura").size).toBe(0);                                                                                // datos inválidos no dan acceso
  });

  it("Fase 5: sin la migración 0021 las automatizaciones no hacen nada y NADA falla (cron, avisos de ingreso/salida y pantalla)", async () => {
    const { automationsReady, loadRules, loadRule, sentLast7Days } = await import("@/lib/automations/store");
    expect(await automationsReady()).toBe(false);
    expect(await loadRules(T)).toEqual(new Map());
    expect(await loadRule(T, "TIME_ALERT")).toBeNull();
    expect((await sentLast7Days(T)).size).toBe(0);
    const { runSlot, runTimeAlerts } = await import("@/lib/automations/run");
    for (const slot of ["morning", "evening"] as const) expect(await runSlot(slot)).toMatchObject({ skipped: "MIGRATION_0021_PENDING", results: [] });
    expect(await runTimeAlerts()).toMatchObject({ skipped: "MIGRATION_0021_PENDING", results: [] });
    const { notifyEntryExit } = await import("@/lib/automations/events");
    expect(await notifyEntryExit({ tenantId: T, childId: "c1", kind: "ENTRY", source: "PLAYGROUND", refId: sessionId })).toEqual({ sent: 0 });
    const { GET } = await import("@/app/api/cron/automations/morning/route");
    process.env.CRON_SECRET = "c".repeat(32);
    const res = await GET(new Request("http://x/api/cron/automations/morning", { headers: { authorization: `Bearer ${"c".repeat(32)}` } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ skipped: "MIGRATION_0021_PENDING" });
  });

  it("al aplicar las migraciones TODO se activa solo, sin redeploy (la comprobación se renueva)", async () => {
    await applyMigrations(migDirs.filter((m) => m >= "0018"));
    const { __resetSchemaCache, schemaStatus, tableExists, ensureSchemaFlags } = await import("@/lib/db/schema");
    const { isLegacyModulesMode, tenantHasModule } = await import("@/lib/plans/modules");
    __resetSchemaCache();                                                               // en producción esto lo hace el paso de 30 s
    expect((await schemaStatus()).ok).toBe(true);
    expect(await tableExists("Impersonation")).toBe(true);
    await ensureSchemaFlags();
    expect(isLegacyModulesMode()).toBe(false);
    // ya manda lo guardado: la migración 0019 dio a este cliente lo equivalente a lo que usaba
    const row = await raw.execute({ sql: `SELECT modules FROM "Tenant" WHERE id = ?`, args: [T] });
    const stored = JSON.parse(String(row.rows[0]!.modules)) as string[];
    expect(tenantHasModule(stored, "RESERVATIONS")).toBe(true);
    expect(tenantHasModule(["PLAYGROUND"], "RESERVATIONS")).toBe(false);                // y el modo de compatibilidad ya no regala nada
    const { extendSession } = await import("@/lib/playground/extend");
    const r = await extendSession({ tenantId: T, userId: owner, sessionId, rateId: "r1", idempotencyKey: "k-legacy-0002" });
    expect(r).toMatchObject({ duplicate: false, contractedMinutes: 60 });                // ahora sí amplía
    const { quotePlayground } = await import("@/lib/billing/service");
    expect((await quotePlayground(T, sessionId, AT_45)).items[0]!.description).toBe("Tarifa 60 min (incluye +30 min ampliados)");
    // y las automatizaciones empiezan a poder usarse (sin reglas encendidas, el cron responde vacío y sin error)
    const { automationsReady } = await import("@/lib/automations/store");
    expect(await automationsReady()).toBe(true);
    const { runSlot } = await import("@/lib/automations/run");
    expect(await runSlot("morning")).toMatchObject({ slot: "morning", results: [] });
  });
});
