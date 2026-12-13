import { createClient } from "@libsql/client";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { assertSafeTestDb } from "../../tests/support/guard-db.ts";
import { MODULE_KEYS } from "../../lib/plans/modules.ts";

// Acceso directo (SQL) a la base de desarrollo SOLO para sembrar y limpiar datos de prueba. Sin importar código de la app.
try { process.loadEnvFile(".env.local"); } catch { /* en CI las variables ya están definidas */ }
export const client = () => {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) throw new Error("TURSO_DATABASE_URL no definida (.env.local)");
  if (!url.startsWith("libsql://") && !url.startsWith("file:")) throw new Error("URL de base de datos inesperada");
  assertSafeTestDb(url); // nunca contra una base con clientes reales
  return createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
};
const now = () => new Date().toISOString();

type Cred = { email: string; password: string };
export type Seed = { tag: string; tenantName: string; planName: string; ludTenantName: string; autoTenantName: string; auto: Cred; autoAdmin: Cred; owner: Cred; victim: Cred; idle: Cred; sa: Cred; teacher: Cred; reception: Cred; lud: Cred; startedAt: string };
// Módulos del establecimiento principal de prueba: todo MENOS WhatsApp, Automatizaciones y SUNAT (así se prueba también lo que no se contrata)
const MAIN_MODULES = MODULE_KEYS.filter((m) => !["WHATSAPP", "AUTOMATIONS", "SUNAT"].includes(m));
// Plantilla «Solo ludoteca» (espejo de lib/plans/templates.ts; una prueba de navegador comprueba lo que ve este cliente)
const LUDOTECA_MODULES = ["PLAYGROUND", "INVENTORY", "EXPENSES", "REPORTS", "STAFF"];

export async function seed(tag: string): Promise<Seed> {
  const c = client(), hash = (p: string) => bcrypt.hash(p, 10);
  const planId = randomUUID(), tenantId = randomUUID(), planName = `${tag}-plan`, tenantName = `${tag} Centro`;
  const pw = (n: string) => `E2e-${n}-${randomUUID().slice(0, 8)}-Aa1`;
  const ludTenantName = `${tag} Ludoteca`, ludPlanId = randomUUID(), ludTenantId = randomUUID();
  const autoTenantName = `${tag} Automatizaciones`, autoPlanId = randomUUID(), autoTenantId = randomUUID();
  const AUTO_MODULES = [...MAIN_MODULES, "WHATSAPP", "AUTOMATIONS"];
  const s: Seed = { tag, tenantName, planName, ludTenantName, autoTenantName, startedAt: now(),
    auto: { email: `${tag}-auto@example.test`, password: pw("aut") }, autoAdmin: { email: `${tag}-autoadm@example.test`, password: pw("aad") },
    owner: { email: `${tag}-owner@example.test`, password: pw("own") }, victim: { email: `${tag}-victim@example.test`, password: pw("vic") },
    idle: { email: `${tag}-idle@example.test`, password: pw("idl") }, sa: { email: `${tag}-sa@example.test`, password: pw("sa") },
    teacher: { email: `${tag}-teacher@example.test`, password: pw("tea") }, reception: { email: `${tag}-recep@example.test`, password: pw("rec") }, lud: { email: `${tag}-lud@example.test`, password: pw("lud") } };
  await c.execute({ sql: `INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES (?,?,?,?,?,?)`, args: [planId, planName, JSON.stringify(MAIN_MODULES), 10, 9900, now()] });
  await c.execute({ sql: `INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [tenantId, tenantName, "ludoteca", "ACTIVE", planId, JSON.stringify(MAIN_MODULES), now(), now()] });
  // Segundo establecimiento: «Solo ludoteca» (sin guardería, pizarra, mensualidades, reservas, marketing, portal, WhatsApp ni SUNAT)
  await c.execute({ sql: `INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES (?,?,?,?,?,?)`, args: [ludPlanId, `${tag}-plan-lud`, JSON.stringify(LUDOTECA_MODULES), 5, 0, now()] });
  await c.execute({ sql: `INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [ludTenantId, ludTenantName, "ludoteca", "ACTIVE", ludPlanId, JSON.stringify(LUDOTECA_MODULES), now(), now()] });
  // Tercer establecimiento: con WhatsApp y Automatizaciones (Fase 5), sin WhatsApp configurado todavía
  await c.execute({ sql: `INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES (?,?,?,?,?,?)`, args: [autoPlanId, `${tag}-plan-auto`, JSON.stringify(AUTO_MODULES), 5, 0, now()] });
  await c.execute({ sql: `INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [autoTenantId, autoTenantName, "ludoteca", "ACTIVE", autoPlanId, JSON.stringify(AUTO_MODULES), now(), now()] });
  const user = async (email: string, name: string, role: string, tenant: string | null, password: string, must: number) =>
    c.execute({ sql: `INSERT INTO "User" ("id","tenantId","email","name","passwordHash","role","mustChangePassword","isActive","failedLogins","sessionVersion","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,1,0,0,?,?)`, args: [randomUUID(), tenant, email, name, await hash(password), role, must, now(), now()] });
  await user(s.owner.email, "Dueña E2E", "OWNER", tenantId, s.owner.password, 1);
  await user(s.victim.email, "Víctima E2E", "ADMIN", tenantId, s.victim.password, 0);
  await user(s.idle.email, "Inactivo E2E", "ADMIN", tenantId, s.idle.password, 0);
  await user(s.teacher.email, "Docente E2E", "TEACHER", tenantId, s.teacher.password, 0);
  await user(s.reception.email, "Recepción E2E", "RECEPTION", tenantId, s.reception.password, 0);
  await user(s.lud.email, "Dueña Ludoteca E2E", "OWNER", ludTenantId, s.lud.password, 0);
  await user(s.auto.email, "Dueña Automatizaciones E2E", "OWNER", autoTenantId, s.auto.password, 0);
  await user(s.autoAdmin.email, "Admin Automatizaciones E2E", "ADMIN", autoTenantId, s.autoAdmin.password, 0);
  await user(s.sa.email, "SuperAdmin E2E", "SUPERADMIN", null, s.sa.password, 0);
  c.close();
  return s;
}

/** Siembra tarifas y `n` familias (apoderado + menor) para el establecimiento de prueba, para medir y probar flujos con volumen realista. */
export async function seedPlayground(tag: string, n = 300) {
  const c = client();
  const t = (await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [`${tag} Centro`] })).rows[0];
  if (!t) throw new Error("establecimiento de prueba no encontrado");
  const tenantId = String(t.id), at = now();
  const rates = [["30 minutos", 30, 1000, 40], ["1 hora", 60, 1800, 35], ["2 horas", 120, 3000, 30]] as const;
  await c.batch(rates.map(([name, minutes, price, extra]) => ({ sql: `INSERT INTO "PlaygroundRate" ("id","tenantId","name","minutes","priceCents","extraMinuteCents") VALUES (?,?,?,?,?,?)`, args: [randomUUID(), tenantId, name, minutes, price, extra] })), "write");
  const first = ["Mateo", "Valentina", "Thiago", "Camila", "Sebastián", "Isabella", "Daniel", "Emma", "Lucas", "Sofía", "Benjamín", "Mía"], last = ["Quispe", "Ramos", "Huamán", "Castillo", "Flores", "Torres", "Mendoza", "Vargas", "Rojas", "Chávez"];
  for (let i = 0; i < n; i += 100) {
    const stmts = [];
    for (let j = i; j < Math.min(n, i + 100); j++) {
      const g = randomUUID(), ch = randomUUID(), child = `${first[j % first.length]} ${last[Math.floor(j / first.length) % last.length]} k${String(j).padStart(3, "0")}`; // «k000»: código único que no se confunde con DNI ni teléfonos
      const dni = String(10_000_000 + j), phone = `9${String(10_000_000 + j)}`;
      stmts.push({ sql: `INSERT INTO "Guardian" ("id","tenantId","fullName","dni","phone","phoneDigits","updatedAt") VALUES (?,?,?,?,?,?,?)`, args: [g, tenantId, `Apoderado ${last[j % last.length]} k${String(j).padStart(3, "0")}`, dni, phone, `51${phone}`, at] });
      stmts.push({ sql: `INSERT INTO "Child" ("id","tenantId","fullName","allergies","updatedAt") VALUES (?,?,?,?,?)`, args: [ch, tenantId, child, j === 7 ? "Alergia severa al maní" : null, at] });
      stmts.push({ sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","relationship","canPickup") VALUES (?,?,?,?,1)`, args: [tenantId, ch, g, "Apoderado"] });
    }
    await c.batch(stmts, "write");
  }
  c.close();
}

/**
 * Borra TODO lo creado por las pruebas (por prefijo `tag`), incluidos los clientes creados desde la interfaz.
 * Genérico: detecta las tablas con `tenantId` y reintenta en varias pasadas hasta resolver el orden de las claves foráneas.
 */
/** Id del establecimiento de prueba por su nombre exacto (para abrir su ficha en el panel del SuperAdmin). */
export async function tenantIdByName(name: string): Promise<string> {
  const c = client();
  const r = (await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [name] })).rows[0];
  c.close();
  if (!r) throw new Error(`establecimiento no encontrado: ${name}`);
  return String(r.id);
}

/** Hace vencer (en el pasado) las sesiones de soporte abiertas de un establecimiento, para probar el vencimiento sin esperar. */
export async function expireActiveImpersonations(tenantId: string) {
  const c = client();
  await c.execute({ sql: `UPDATE "Impersonation" SET "startedAt" = ?, "expiresAt" = ? WHERE "tenantId" = ? AND "endedAt" IS NULL`, args: [new Date(Date.now() - 120 * 60_000).toISOString(), new Date(Date.now() - 60_000).toISOString(), tenantId] });
  c.close();
}

export async function cleanup(tag: string, startedAt: string) {
  const c = client();
  const like = `%${tag.replace(/[\\%_]/g, "\\$&")}%`;
  const ids = async (sql: string) => (await c.execute({ sql, args: [like] })).rows.map((r) => String(r.id));
  const tenants = await ids(`SELECT "id" FROM "Tenant" WHERE "name" LIKE ? ESCAPE '\\'`);
  const users = await ids(`SELECT "id" FROM "User" WHERE "email" LIKE ? ESCAPE '\\'`);
  const plans = await ids(`SELECT "id" FROM "Plan" WHERE "name" LIKE ? ESCAPE '\\'`);
  const inList = (a: string[]) => a.map(() => "?").join(",") || "NULL";
  const tables = (await c.execute(`SELECT m.name AS name FROM sqlite_master m JOIN pragma_table_info(m.name) p ON p.name = 'tenantId' WHERE m.type = 'table' AND m.name NOT IN ('Tenant')`)).rows.map((r) => String(r.name));
  const stmts: { sql: string; args: string[] }[] = [];
  if (tenants.length) for (const t of tables) stmts.push({ sql: `DELETE FROM "${t}" WHERE "tenantId" IN (${inList(tenants)})`, args: tenants });
  if (users.length) { stmts.push({ sql: `DELETE FROM "AuditLog" WHERE "actorId" IN (${inList(users)})`, args: users }); stmts.push({ sql: `DELETE FROM "User" WHERE "id" IN (${inList(users)})`, args: users }); }
  if (tenants.length) stmts.push({ sql: `DELETE FROM "Tenant" WHERE "id" IN (${inList(tenants)})`, args: tenants });
  if (plans.length) stmts.push({ sql: `DELETE FROM "Plan" WHERE "id" IN (${inList(plans)})`, args: plans });
  // Varias pasadas: una sentencia que falla por una clave foránea se reintenta cuando sus dependientes ya se borraron
  let pending = stmts, lastErr: unknown = null;
  for (let pass = 0; pass < 8 && pending.length; pass++) {
    const failed: typeof pending = [];
    for (const st of pending) { try { await c.execute(st); } catch (e) { failed.push(st); lastErr = e; } }
    if (failed.length === pending.length && pass > 0 && failed.length === pending.length) { /* sin progreso: se reintenta hasta agotar pasadas */ }
    pending = failed;
  }
  await c.execute({ sql: `DELETE FROM "LoginAttempt" WHERE "createdAt" >= ?`, args: [startedAt] });
  c.close();
  if (pending.length) throw new Error(`Limpieza incompleta (${pending.length} sentencias): ${String(lastErr).slice(0, 200)}`);
}
