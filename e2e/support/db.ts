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
  if (!url.startsWith("libsql://") && !url.startsWith("file:") && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url)) throw new Error("URL de base de datos inesperada");
  assertSafeTestDb(url); // nunca contra una base con clientes reales
  return createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
};
const now = () => new Date().toISOString();

type Cred = { email: string; password: string };
export type Seed = { tag: string; tenantName: string; planName: string; ludTenantName: string; autoTenantName: string; auto: Cred; autoAdmin: Cred; evTenantName: string; ev: Cred; evRecep: Cred; owner: Cred; victim: Cred; idle: Cred; sa: Cred; teacher: Cred; reception: Cred; lud: Cred; startedAt: string };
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
  const evTenantName = `${tag} Eventos`, evPlanId = randomUUID(), evTenantId = randomUUID();
  const s: Seed = { tag, tenantName, planName, ludTenantName, autoTenantName, evTenantName, startedAt: now(),
    ev: { email: `${tag}-ev@example.test`, password: pw("evo") }, evRecep: { email: `${tag}-evrec@example.test`, password: pw("evr") },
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
  // Cuarto establecimiento: eventos y shows (Fase 6b), con su propia caja y espacios, para no interferir con los demás
  await c.execute({ sql: `INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES (?,?,?,?,?,?)`, args: [evPlanId, `${tag}-plan-ev`, JSON.stringify(MAIN_MODULES), 5, 0, now()] });
  await c.execute({ sql: `INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [evTenantId, evTenantName, "eventos", "ACTIVE", evPlanId, JSON.stringify(MAIN_MODULES), now(), now()] });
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
  await user(s.ev.email, "Dueña Eventos E2E", "OWNER", evTenantId, s.ev.password, 0);
  await user(s.evRecep.email, "Recepción Eventos E2E", "RECEPTION", evTenantId, s.evRecep.password, 0);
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

/**
 * Fase 6a: escenario de retiro e incidentes en el establecimiento «Automatizaciones» de la siembra (tiene Ludoteca y Guardería).
 * Un menor en ludoteca con apoderado (DNI 40111222), otro apoderado SIN permiso de recoger y dos personas autorizadas
 * (una con DNI 45678901 y otra sin DNI); un segundo menor en ludoteca; un menor presente en guardería; una incidencia; y caja abierta.
 */
export async function seedPickupScenario(tag: string) {
  const c = client(), at = now();
  const one = async (sql: string, args: string[]) => { const r = (await c.execute({ sql, args })).rows[0]; if (!r) throw new Error(`no encontrado: ${args[0]}`); return String(r.id); };
  const tenantId = await one(`SELECT "id" FROM "Tenant" WHERE "name" = ?`, [`${tag} Automatizaciones`]);
  const owner = await one(`SELECT "id" FROM "User" WHERE "email" = ?`, [`${tag}-auto@example.test`]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const id = () => randomUUID();
  const rate = id(), g1 = id(), g2 = id(), k1 = id(), k2 = id(), k3 = id(), enr = id();
  const stmts = [
    { sql: `INSERT INTO "PlaygroundRate" ("id","tenantId","name","minutes","priceCents","extraMinuteCents") VALUES (?,?,?,?,?,?)`, args: [rate, tenantId, "30 minutos", 30, 1000, 40] },
    { sql: `INSERT INTO "Guardian" ("id","tenantId","fullName","dni","phone","phoneDigits","updatedAt") VALUES (?,?,?,?,?,?,?)`, args: [g1, tenantId, "María Pérez Retiro", "40111222", "987100001", "987100001", at] },
    { sql: `INSERT INTO "Guardian" ("id","tenantId","fullName","dni","phone","phoneDigits","updatedAt") VALUES (?,?,?,?,?,?,?)`, args: [g2, tenantId, "Pedro Soto Retiro", "40111223", "987100002", "987100002", at] },
    { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [k1, tenantId, "Luis Retiro", at] },
    { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [k2, tenantId, "Teo Denegado", at] },
    { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [k3, tenantId, "Ana Guardería", at] },
    { sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","relationship","canPickup") VALUES (?,?,?,?,1)`, args: [tenantId, k1, g1, "Madre"] },
    { sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","relationship","canPickup") VALUES (?,?,?,?,0)`, args: [tenantId, k1, g2, "Padre"] },
    { sql: `INSERT INTO "AuthorizedPickup" ("id","tenantId","childId","fullName","dni","relationship","isActive","createdById","createdAt") VALUES (?,?,?,?,?,?,1,?,?)`, args: [id(), tenantId, k1, "Tía Rosa", "45678901", "Tía", owner, at] },
    { sql: `INSERT INTO "AuthorizedPickup" ("id","tenantId","childId","fullName","dni","relationship","isActive","createdById","createdAt") VALUES (?,?,?,?,NULL,?,1,?,?)`, args: [id(), tenantId, k3, "Vecina Ana", "Vecina", owner, at] },
    { sql: `INSERT INTO "PlaygroundSession" ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById") VALUES (?,?,?,?,?,'OPEN',?,30,1000,40,?)`, args: [id(), tenantId, k1, rate, "7", new Date(Date.now() - 10 * 60_000).toISOString(), owner] },
    { sql: `INSERT INTO "PlaygroundSession" ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById") VALUES (?,?,?,?,?,'OPEN',?,30,1000,40,?)`, args: [id(), tenantId, k2, rate, "8", new Date(Date.now() - 5 * 60_000).toISOString(), owner] },
    { sql: `INSERT INTO "Enrollment" ("id","tenantId","childId","schoolYear","startDate","createdById","createdAt") VALUES (?,?,?,?,?,?,?)`, args: [enr, tenantId, k3, 2026, "2026-03-01", owner, at] },
    { sql: `INSERT INTO "DaycareAttendance" ("id","tenantId","childId","enrollmentId","date","status","checkInAt") VALUES (?,?,?,?,?,'PRESENT',?)`, args: [id(), tenantId, k3, enr, today, at] },
    { sql: `INSERT INTO "PlaygroundIncident" ("id","tenantId","childId","type","description","reportedById","createdAt") VALUES (?,?,?,?,?,?,?)`, args: [id(), tenantId, k1, "FALL", "se cayó del tobogán", owner, at] },
    { sql: `INSERT INTO "CashRegisterSession" ("id","tenantId","openingBalanceCents","openedById") VALUES (?,?,?,?)`, args: [id(), tenantId, 0, owner] },
  ];
  await c.batch(stmts, "write");
  c.close();
}

/** Fase 6b: espacios, un insumo con stock y la caja abierta del establecimiento «Eventos». */
export async function seedEventsScenario(tag: string) {
  const c = client(), at = now();
  const tenantId = String((await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [`${tag} Eventos`] })).rows[0]!.id);
  const owner = String((await c.execute({ sql: `SELECT "id" FROM "User" WHERE "email" = ?`, args: [`${tag}-ev@example.test`] })).rows[0]!.id);
  await c.batch([
    { sql: `INSERT INTO "ReservationSpace" ("id","tenantId","name","capacity","isActive","createdAt") VALUES (?,?,?,?,1,?)`, args: [randomUUID(), tenantId, "Salón E2E", 40, at] },
    { sql: `INSERT INTO "ReservationSpace" ("id","tenantId","name","capacity","isActive","createdAt") VALUES (?,?,?,?,1,?)`, args: [randomUUID(), tenantId, "Sala chica E2E", 15, at] },
    { sql: `INSERT INTO "Product" ("id","tenantId","name","sku","stock","priceCents","isActive","createdAt","updatedAt") VALUES (?,?,?,?,?,?,1,?,?)`, args: [randomUUID(), tenantId, "Globos E2E", `${tag}-GLO`.slice(0, 40), 100, 100, at, at] },
    { sql: `INSERT INTO "CashRegisterSession" ("id","tenantId","openingBalanceCents","openedById") VALUES (?,?,?,?)`, args: [randomUUID(), tenantId, 100000, owner] },
  ], "write");
  c.close();
}

/** Fase 6c: una reserva reconocible en el establecimiento «Eventos» (para probar la búsqueda global y la revisión responsiva). Devuelve su id. */
export async function seedSearchReservation(tag: string): Promise<string> {
  const c = client(), at = now(), id = randomUUID();
  const tenantId = String((await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [`${tag} Eventos`] })).rows[0]!.id);
  const prev = (await c.execute({ sql: `SELECT "id" FROM "Reservation" WHERE "tenantId" = ? AND "contactName" = 'Cliente Búsqueda E2E' LIMIT 1`, args: [tenantId] })).rows[0];
  if (prev) { c.close(); return String(prev.id); }                                   // idempotente: la usan varios specs
  const owner = String((await c.execute({ sql: `SELECT "id" FROM "User" WHERE "email" = ?`, args: [`${tag}-ev@example.test`] })).rows[0]!.id);
  let spaceId = (await c.execute({ sql: `SELECT "id" FROM "ReservationSpace" WHERE "tenantId" = ? LIMIT 1`, args: [tenantId] })).rows[0]?.id as string | undefined;
  if (!spaceId) { spaceId = randomUUID(); await c.execute({ sql: `INSERT INTO "ReservationSpace" ("id","tenantId","name","capacity","isActive","createdAt") VALUES (?,?,?,?,1,?)`, args: [spaceId, tenantId, "Salón búsqueda E2E", 40, at] }); }
  await c.execute({ sql: `INSERT INTO "Reservation" ("id","tenantId","serviceType","spaceId","contactName","contactPhone","date","startTime","endTime","attendees","status","totalAmountCents","advanceRequiredCents","advancePaidCents","createdById","createdAt","updatedAt") VALUES (?,?,'CUMPLEANOS',?,?,?,?,?,?,?,'PENDING',30000,10000,0,?,?,?)`,
    args: [id, tenantId, spaceId, "Cliente Búsqueda E2E", "988777666", new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10), "10:00", "12:00", 20, owner, at, at] });
  c.close();
  return id;
}

/** Datos mínimos para que la revisión responsiva recorra pantallas CON contenido (formularios de edición, listas, tablas); idempotente. */
export async function seedResponsiveData(tag: string) {
  const c = client(), at = now();
  const id = async (sql: string, args: string[]) => { const r = (await c.execute({ sql, args })).rows[0]; return r ? String(r.id) : null; };
  const evTenant = (await id(`SELECT "id" FROM "Tenant" WHERE "name" = ?`, [`${tag} Eventos`]))!, evUser = (await id(`SELECT "id" FROM "User" WHERE "email" = ?`, [`${tag}-ev@example.test`]))!;
  if (!(await id(`SELECT "id" FROM "EventPackage" WHERE "tenantId" = ? AND "name" = ?`, [evTenant, "Paquete responsivo"]))) {
    await c.execute({ sql: `INSERT INTO "EventPackage" ("id","tenantId","name","serviceType","basePriceCents","durationMinutes","includedGuests","advanceBp","checklist","isActive","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`, args: [randomUUID(), evTenant, "Paquete responsivo", "CUMPLEANOS", 25000, 120, 15, 5000, JSON.stringify(["Decorar", "Torta"]), at, at] });
    await c.execute({ sql: `INSERT INTO "EventExtra" ("id","tenantId","name","priceCents","unit","isActive","createdAt","updatedAt") VALUES (?,?,?,?,?,1,?,?)`, args: [randomUUID(), evTenant, "Extra responsivo", 350, "PER_GUEST", at, at] });
  }
  const auto = (await id(`SELECT "id" FROM "Tenant" WHERE "name" = ?`, [`${tag} Automatizaciones`]))!, autoUser = (await id(`SELECT "id" FROM "User" WHERE "email" = ?`, [`${tag}-auto@example.test`]))!;
  if (!(await id(`SELECT "id" FROM "PlaygroundIncident" WHERE "tenantId" = ? AND "description" = ?`, [auto, "incidencia responsiva"]))) {
    let kid = await id(`SELECT "id" FROM "Child" WHERE "tenantId" = ? AND "fullName" = ?`, [auto, "Niño responsivo"]);
    if (!kid) { kid = randomUUID(); await c.execute({ sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [kid, auto, "Niño responsivo", at] }); }
    await c.execute({ sql: `INSERT INTO "PlaygroundIncident" ("id","tenantId","childId","type","description","reportedById","createdAt") VALUES (?,?,?,?,?,?,?)`, args: [randomUUID(), auto, kid, "FALL", "incidencia responsiva", autoUser, at] });
  }
  void evUser;
  c.close();
}

/**
 * Fase 7: escenario de control de tiempo y cuentas de consumo en el establecimiento «Eventos» (tiene ludoteca, inventario y reservas).
 * Tres menores con sesión abierta en momentos distintos (quedan 8 min · 2 min pasados · 20 min pasados de 60 contratados), dos productos con
 * stock, una reserva confirmada con adelanto y la caja abierta (si no hay un turno abierto). Idempotente.
 */
export async function seedTimeAccountsScenario(tag: string) {
  const c = client(), at = now();
  const one = async (sql: string, args: string[]) => { const r = (await c.execute({ sql, args })).rows[0]; return r ? String(r.id) : null; };
  const tenantId = (await one(`SELECT "id" FROM "Tenant" WHERE "name" = ?`, [`${tag} Eventos`]))!, owner = (await one(`SELECT "id" FROM "User" WHERE "email" = ?`, [`${tag}-ev@example.test`]))!;
  if (await one(`SELECT "id" FROM "Product" WHERE "tenantId" = ? AND "name" = ?`, [tenantId, "Gaseosa E2E"])) { c.close(); return; }
  const rate = randomUUID();
  const stmts = [
    { sql: `INSERT INTO "PlaygroundRate" ("id","tenantId","name","minutes","priceCents","extraMinuteCents") VALUES (?,?,?,?,?,?)`, args: [rate, tenantId, "Hora E2E", 60, 2000, 50] },
    { sql: `INSERT INTO "Product" ("id","tenantId","name","sku","stock","priceCents","isActive","createdAt","updatedAt") VALUES (?,?,?,?,?,?,1,?,?)`, args: [randomUUID(), tenantId, "Gaseosa E2E", `${tag}-GAS`.slice(0, 40), 50, 350, at, at] },
    { sql: `INSERT INTO "Product" ("id","tenantId","name","sku","stock","priceCents","isActive","createdAt","updatedAt") VALUES (?,?,?,?,?,?,1,?,?)`, args: [randomUUID(), tenantId, "Torta E2E", `${tag}-TOR`.slice(0, 40), 5, 5000, at, at] },
    { sql: `INSERT INTO "Reservation" ("id","tenantId","serviceType","contactName","contactPhone","date","startTime","endTime","attendees","status","totalAmountCents","advanceRequiredCents","advancePaidCents","createdById","createdAt","updatedAt") VALUES (?,?,'LUDOTECA',?,?,?,?,?,?,'CONFIRMED',30000,10000,10000,?,?,?)`,
      args: [randomUUID(), tenantId, "Anfitrión Cuenta E2E", "988111222", new Date(Date.now() + 25 * 86_400_000).toISOString().slice(0, 10), "15:00", "16:00", 8, owner, at, at] },
  ];
  for (const [name, bracelet, minsAgo] of [["Ana Tiempo E2E", "T1", 52], ["Beto Tiempo E2E", "T2", 62], ["Carla Tiempo E2E", "T3", 80]] as const) {
    const child = randomUUID();
    stmts.push({ sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [child, tenantId, name, at] });
    stmts.push({ sql: `INSERT INTO "PlaygroundSession" ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById") VALUES (?,?,?,?,?,'OPEN',?,60,2000,50,?)`, args: [randomUUID(), tenantId, child, rate, bracelet, new Date(Date.now() - minsAgo * 60_000).toISOString(), owner] });
  }
  if (!(await one(`SELECT "id" FROM "CashRegisterSession" WHERE "tenantId" = ? AND "status" = 'OPEN'`, [tenantId]))) stmts.push({ sql: `INSERT INTO "CashRegisterSession" ("id","tenantId","openingBalanceCents","openedById") VALUES (?,?,?,?)`, args: [randomUUID(), tenantId, 50000, owner] });
  await c.batch(stmts, "write");
  c.close();
}

/** Mueve la entrada de la sesión abierta de un menor para simular que lleva `minutes` dentro (los relojes de la pantalla salen de ese instante). */
export async function setSessionMinutesIn(tag: string, childName: string, minutes: number) {
  const c = client();
  const tenantId = String((await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [`${tag} Eventos`] })).rows[0]!.id);
  await c.execute({ sql: `UPDATE "PlaygroundSession" SET "checkInAt" = ? WHERE "tenantId" = ? AND "status" = 'OPEN' AND "childId" IN (SELECT "id" FROM "Child" WHERE "tenantId" = ? AND "fullName" = ?)`, args: [new Date(Date.now() - minutes * 60_000).toISOString(), tenantId, tenantId, childName] });
  c.close();
}

/** Id de la reserva de un contacto en el establecimiento «Eventos» (para abrir su ficha directamente). */
export async function reservationIdFor(tag: string, contactName: string): Promise<string> {
  const c = client();
  const r = (await c.execute({ sql: `SELECT r."id" AS id FROM "Reservation" r JOIN "Tenant" t ON t."id" = r."tenantId" WHERE t."name" = ? AND r."contactName" = ?`, args: [`${tag} Eventos`, contactName] })).rows[0];
  c.close();
  if (!r) throw new Error(`reserva no encontrada: ${contactName}`);
  return String(r.id);
}

/**
 * V2-1: menores y un apoderado reconocibles en el establecimiento «Eventos» para probar ingresos con zona, excepciones y ticket.
 * Idempotente. Los nombres llevan «V2» para poder limpiarlos sin tocar el resto de los escenarios.
 */
export async function seedLudotecaV2Scenario(tag: string) {
  const c = client(), at = now();
  const tenantId = String((await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [`${tag} Eventos`] })).rows[0]!.id);
  if ((await c.execute({ sql: `SELECT "id" FROM "Child" WHERE "tenantId" = ? AND "fullName" = ?`, args: [tenantId, "Zeta Uno V2"] })).rows.length) { c.close(); return; }
  const g = randomUUID();
  const stmts = [{ sql: `INSERT INTO "Guardian" ("id","tenantId","fullName","phone","phoneDigits","updatedAt") VALUES (?,?,?,?,?,?)`, args: [g, tenantId, "Rosa Quispe V2", "987654321", "987654321", at] }];
  for (const name of ["Zeta Uno V2", "Zeta Dos V2", "Zeta Tres V2", "Zeta Cuatro V2"]) {
    const child = randomUUID();
    stmts.push({ sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [child, tenantId, name, at] });
    stmts.push({ sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","canPickup","isEmergencyContact") VALUES (?,?,?,1,0)`, args: [tenantId, child, g] });
  }
  await c.batch(stmts, "write");
  c.close();
}

/** V2-1: deja el establecimiento «Eventos» como estaba (sin sesiones, tickets, zonas ni ajustes de la V2-1) para no afectar a las demás pruebas. */
export async function resetLudotecaV2(tag: string) {
  const c = client();
  const tenantId = String((await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [`${tag} Eventos`] })).rows[0]!.id);
  const kids = `(SELECT "id" FROM "Child" WHERE "tenantId" = ? AND "fullName" LIKE 'Zeta % V2')`;
  const sessions = `(SELECT "id" FROM "PlaygroundSession" WHERE "tenantId" = ? AND "childId" IN ${kids})`;
  const stmts = [
    { sql: `DELETE FROM "PlaygroundTicket" WHERE "tenantId" = ? AND "sessionId" IN ${sessions}`, args: [tenantId, tenantId, tenantId] },
    { sql: `DELETE FROM "PlaySessionZone" WHERE "tenantId" = ? AND "sessionId" IN ${sessions}`, args: [tenantId, tenantId, tenantId] },
    { sql: `DELETE FROM "PlayCapacityException" WHERE "tenantId" = ?`, args: [tenantId] },
    { sql: `DELETE FROM "PlaygroundSession" WHERE "tenantId" = ? AND "childId" IN ${kids}`, args: [tenantId, tenantId] },
    { sql: `DELETE FROM "PlayCapacityRule" WHERE "tenantId" = ?`, args: [tenantId] },
    { sql: `DELETE FROM "PlayZone" WHERE "tenantId" = ?`, args: [tenantId] },
    { sql: `DELETE FROM "PlayCapacitySettings" WHERE "tenantId" = ?`, args: [tenantId] },
    { sql: `DELETE FROM "PlaygroundTicketSettings" WHERE "tenantId" = ?`, args: [tenantId] },
    { sql: `DELETE FROM "PlaygroundOverageRule" WHERE "tenantId" = ?`, args: [tenantId] },
  ];
  for (const st of stmts) await c.execute(st);
  c.close();
}

/**
 * V2-4: una familia en «Eventos» (apoderada con DNI 40999111 y dos hijos vinculados que pueden recoger) para vender membresías, y una sesión abierta del hijo mayor
 * (50 min dentro de una hora contratada) para ver el cobro con la membresía aplicada.
 */
export async function seedMembershipScenario(tag: string) {
  const c = client(), at = now();
  const one = async (sql: string, args: string[]) => { const r = (await c.execute({ sql, args })).rows[0]; return r ? String(r.id) : null; };
  const tenantId = (await one(`SELECT "id" FROM "Tenant" WHERE "name" = ?`, [`${tag} Eventos`]))!, owner = (await one(`SELECT "id" FROM "User" WHERE "email" = ?`, [`${tag}-ev@example.test`]))!;
  if (await one(`SELECT "id" FROM "Guardian" WHERE "tenantId" = ? AND "dni" = ?`, [tenantId, "40999111"])) { c.close(); return; }
  const rate = (await one(`SELECT "id" FROM "PlaygroundRate" WHERE "tenantId" = ? LIMIT 1`, [tenantId]))!;
  const g = randomUUID(), k1 = randomUUID(), k2 = randomUUID();
  await c.batch([
    { sql: `INSERT INTO "Guardian" ("id","tenantId","fullName","dni","phone","phoneDigits","loyaltyPoints","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [g, tenantId, "Familia Membresía E2E", "40999111", "987654321", "987654321", 300, at] },
    { sql: `INSERT INTO "LoyaltyLedger" ("id","tenantId","guardianId","type","points","balanceAfter","note","createdAt") VALUES (?,?,?,'EARN',300,300,'Puntos de la siembra E2E',?)`, args: [randomUUID(), tenantId, g, at] },
    { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [k1, tenantId, "Hijo Mem E2E", at] },
    { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [k2, tenantId, "Hija Mem E2E", at] },
    { sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","relationship","canPickup") VALUES (?,?,?,?,1)`, args: [tenantId, k1, g, "Madre"] },
    { sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","relationship","canPickup") VALUES (?,?,?,?,1)`, args: [tenantId, k2, g, "Madre"] },
    { sql: `INSERT INTO "PlaygroundSession" ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById") VALUES (?,?,?,?,'M1','OPEN',?,60,2000,50,?)`, args: [randomUUID(), tenantId, k1, rate, new Date(Date.now() - 50 * 60_000).toISOString(), owner] },
  ], "write");
  c.close();
}

/**
 * V2-7: portal de padres con membresías y talleres. En «Eventos»: portal habilitado, una apoderada (DNI 40777111) con un hijo, una membresía
 * por vencer con una sola visita, un taller con inscripción sin pagar, una sesión mañana y dos observaciones (una visible y otra reservada).
 * Devuelve un código de acceso de un solo uso válido (se guarda su HMAC, igual que en producción).
 */
export async function seedPortalV2Scenario(tag: string) {
  const { hashAccessCode } = await import("../../lib/portal/identity.ts");
  const c = client(), at = now();
  const lima = (plus: number) => new Date(Date.now() + plus * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Lima" });
  const one = async (sql: string, args: string[]) => { const r = (await c.execute({ sql, args })).rows[0]; return r ? String(r.id) : null; };
  const tenantId = (await one(`SELECT "id" FROM "Tenant" WHERE "name" = ?`, [`${tag} Eventos`]))!, owner = (await one(`SELECT "id" FROM "User" WHERE "email" = ?`, [`${tag}-ev@example.test`]))!;
  const portalCode = `PV${String(Date.now()).slice(-6)}`;
  const [g, kid, plan, mem, ws, sess, enr, codeId] = Array.from({ length: 8 }, () => randomUUID());
  const code = String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
  await c.batch([
    { sql: `UPDATE "Tenant" SET "portalEnabled" = 1, "portalCode" = ? WHERE "id" = ?`, args: [portalCode, tenantId] },
    { sql: `INSERT INTO "Guardian" ("id","tenantId","fullName","dni","phone","phoneDigits","updatedAt") VALUES (?,?,?,?,?,?,?)`, args: [g!, tenantId, "Madre Portal E2E", "40777111", "955000111", "955000111", at] },
    { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [kid!, tenantId, "Hijo Portal E2E", at] },
    { sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","relationship","canPickup") VALUES (?,?,?,?,1)`, args: [tenantId, kid!, g!, "Madre"] },
    { sql: `INSERT INTO "MembershipPlan" ("id","tenantId","name","priceCents","updatedAt") VALUES (?,?,?,?,?)`, args: [plan!, tenantId, "Plan Portal E2E", 12000, at] },
    { sql: `INSERT INTO "Membership" ("id","tenantId","planId","planName","planKind","status","startsOn","endsOn","visitsLeft","priceCents","createdById","updatedAt") VALUES (?,?,?,?,'VISITS','ACTIVE',?,?,1,12000,?,?)`, args: [mem!, tenantId, plan!, "Pase de visitas Portal E2E", lima(-20), lima(3), owner, at] },
    { sql: `INSERT INTO "MembershipChild" ("id","tenantId","membershipId","childId") VALUES (?,?,?,?)`, args: [randomUUID(), tenantId, mem!, kid!] },
    { sql: `INSERT INTO "Workshop" ("id","tenantId","name","category","responsibleName","updatedAt") VALUES (?,?,?,'ARTE','Profe Reservada E2E',?)`, args: [ws!, tenantId, "Pintura Portal E2E", at] },
    { sql: `INSERT INTO "WorkshopEnrollment" ("id","tenantId","workshopId","childId","status","priceCents","payStatus","createdById","updatedAt") VALUES (?,?,?,?,'ACTIVE',4000,'PENDING',?,?)`, args: [enr!, tenantId, ws!, kid!, owner, at] },
    { sql: `INSERT INTO "WorkshopSession" ("id","tenantId","workshopId","date","startTime","endTime","capacity","updatedAt") VALUES (?,?,?,?,'16:00','17:00',5,?)`, args: [sess!, tenantId, ws!, lima(1), at] },
    { sql: `INSERT INTO "WorkshopProgress" ("id","tenantId","workshopId","childId","rating","note","visibleToParents","createdById") VALUES (?,?,?,?,4,'Mezcló colores con mucha creatividad',1,?)`, args: [randomUUID(), tenantId, ws!, kid!, owner] },
    { sql: `INSERT INTO "WorkshopProgress" ("id","tenantId","workshopId","childId","rating","note","visibleToParents","createdById") VALUES (?,?,?,?,2,'NOTA-RESERVADA-DOCENTE',0,?)`, args: [randomUUID(), tenantId, ws!, kid!, owner] },
    { sql: `INSERT INTO "ParentAccessCode" ("id","tenantId","guardianId","codeHash","expiresAt","createdById") VALUES (?,?,?,?,?,?)`, args: [codeId!, tenantId, g!, hashAccessCode(codeId!, code), new Date(Date.now() + 15 * 60_000).toISOString(), owner] },
  ], "write");
  c.close();
  return { portalCode, dni: "40777111", code, tenantId };
}

/** Cambia los módulos de un establecimiento de la siembra (para probar lo que pasa cuando un módulo no está contratado). */
export async function setTenantModules(tenantId: string, modules: string[]) {
  const c = client();
  await c.execute({ sql: `UPDATE "Tenant" SET "modules" = ? WHERE "id" = ?`, args: [JSON.stringify(modules), tenantId] });
  c.close();
}
export async function getTenantModules(tenantId: string): Promise<string[]> {
  const c = client();
  const r = await c.execute({ sql: `SELECT "modules" FROM "Tenant" WHERE "id" = ?`, args: [tenantId] });
  c.close();
  return JSON.parse(String(r.rows[0]!.modules)) as string[];
}

/** Genera otro código de acceso de un solo uso para la apoderada con ese DNI (como lo haría el personal). */
export async function issueCode(tenantId: string, dni: string) {
  const { hashAccessCode } = await import("../../lib/portal/identity.ts");
  const c = client();
  const g = (await c.execute({ sql: `SELECT "id" FROM "Guardian" WHERE "tenantId" = ? AND "dni" = ?`, args: [tenantId, dni] })).rows[0]!;
  const u = (await c.execute({ sql: `SELECT "id" FROM "User" WHERE "tenantId" = ? LIMIT 1`, args: [tenantId] })).rows[0]!;
  const id = randomUUID(), code = String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
  await c.execute({ sql: `INSERT INTO "ParentAccessCode" ("id","tenantId","guardianId","codeHash","expiresAt","createdById") VALUES (?,?,?,?,?,?)`, args: [id, tenantId, String(g.id), hashAccessCode(id, code), new Date(Date.now() + 15 * 60_000).toISOString(), String(u.id)] });
  c.close();
  return code;
}

/** V2-22: un menor con sesión abierta (hace 10 min) en «Eventos», para probar que Caja lo lista y que una cuenta de mesa se puede cargar a su sesión. */
export async function seedCajaSession(tag: string, childName: string, bracelet: string) {
  const c = client(), at = now();
  const one = async (sql: string, args: string[]) => { const r = (await c.execute({ sql, args })).rows[0]; return r ? String(r.id) : null; };
  const tenantId = (await one(`SELECT "id" FROM "Tenant" WHERE "name" = ?`, [`${tag} Eventos`]))!, owner = (await one(`SELECT "id" FROM "User" WHERE "email" = ?`, [`${tag}-ev@example.test`]))!;
  const rate = (await one(`SELECT "id" FROM "PlaygroundRate" WHERE "tenantId" = ? AND "name" = ?`, [tenantId, "Hora E2E"]))!;
  const child = randomUUID();
  await c.batch([
    { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [child, tenantId, childName, at] },
    { sql: `INSERT INTO "PlaygroundSession" ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById") VALUES (?,?,?,?,?,'OPEN',?,60,2000,50,?)`, args: [randomUUID(), tenantId, child, rate, bracelet, new Date(Date.now() - 10 * 60_000).toISOString(), owner] },
  ], "write");
  c.close();
}
