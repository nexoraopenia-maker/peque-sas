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

describe("código nuevo sobre una base SIN las migraciones 0018 a 0034", () => {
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

  it("detecta el atraso: las tablas nuevas no existen y faltan exactamente 0018 a 0035", async () => {
    const { tableExists, schemaStatus, migrationApplied, __resetSchemaCache } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await tableExists("LoginAttempt")).toBe(true);
    expect(await tableExists("Impersonation")).toBe(false);
    expect(await tableExists("ImpersonationEvent")).toBe(false);
    expect(await tableExists("PlaygroundExtension")).toBe(false);
    expect(await migrationApplied("0019_modules")).toBe(false);
    expect(await migrationApplied("0017_onboarding")).toBe(true);
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0018_playground_extension", "0019_modules", "0020_impersonation", "0021_automations", "0022_pickup_incidents", "0023_events", "0024_import_batches", "0025_time_accounts", "0026_ludoteca_v2", "0027_catalog_recipes", "0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"], expected: 35, applied: 17 });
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
    expect(q.totalCents).toBe(1000 + 10 * 40);                                      // 45 min con 30 contratados: 15 de exceso − 5 de tolerancia por defecto (V2-16)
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

  it("Fase 6a: con 0018–0021 pero SIN la 0022 (el estado real de producción tras la Fase 5) el retiro, las incidencias y las alertas siguen funcionando y nada falla", async () => {
    await applyMigrations(migDirs.filter((m) => m >= "0018" && m < "0022"));
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0022_pickup_incidents", "0023_events", "0024_import_batches", "0025_time_accounts", "0026_ludoteca_v2", "0027_catalog_recipes", "0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    // datos que ya existen en producción: una regla de la Fase 5, una persona autorizada y una incidencia
    await raw.execute({ sql: `INSERT INTO "AutomationRule" ("id","tenantId","ruleKey","enabled","templateName","params","updatedAt") VALUES ('ar1',?,'TIME_ALERT',1,'tpl_viva','{"recipient":"INTERNAL","internalPhone":"955000111","windowMinutes":7}',?)`, args: [T, now] });
    await raw.execute({ sql: `INSERT INTO "AuthorizedPickup" ("id","tenantId","childId","fullName","dni","isActive","createdById","createdAt") VALUES ('ap1',?,'c1','Tía Rosa','12345678',1,?,?)`, args: [T, owner, now] });
    await raw.execute({ sql: `INSERT INTO "PlaygroundIncident" ("id","tenantId","childId","type","description","reportedById","createdAt") VALUES ('inc1',?,'c1','FALL','se cayó del tobogán',?,?)`, args: [T, owner, now] });
    // la CHECK de la 0021 no admite las reglas nuevas: por eso la pantalla las bloquea hasta migrar
    await expect(raw.execute({ sql: `INSERT INTO "AutomationRule" ("id","tenantId","ruleKey","enabled","updatedAt") VALUES ('ar2',?,'INCIDENT_ALERT',1,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    const { ruleSchemaReady } = await import("@/lib/automations/store");
    const { ruleDef } = await import("@/lib/automations/rules");
    expect(await ruleSchemaReady(ruleDef("INCIDENT_ALERT"))).toBe(false);
    expect(await ruleSchemaReady(ruleDef("TIME_ALERT"))).toBe(true);                    // las reglas de la Fase 5 no dependen de la 0022
    // retiro: se valida la persona autorizada (sin tabla de vigencias) y la bitácora se omite sin error
    const { resolvePickup } = await import("@/lib/safety/pickup");
    expect(await resolvePickup(T, "c1", { kind: "AUTHORIZED", id: "ap1" })).toMatchObject({ kind: "AUTHORIZED", name: "Tía Rosa", dni: "12345678" });
    const { recordPickupEvent } = await import("@/lib/safety/events");
    expect(await recordPickupEvent({ tenantId: T, childId: "c1", source: "PLAYGROUND", refId: sessionId, outcome: "RELEASED", personKind: "AUTHORIZED", recordedById: owner })).toBeNull();
    const { logDenied } = await import("@/lib/safety/denied");
    const scheduled: unknown[] = [];
    expect(await logDenied({ tenantId: T, userId: owner, childId: "c1", source: "PLAYGROUND", refId: sessionId, personName: "Desconocido", note: "x" }, (f) => scheduled.push(f))).toBeNull();
    expect(scheduled).toHaveLength(0);
    const { notifyPickupDenied, notifyIncidentAlert } = await import("@/lib/automations/alerts");
    expect(await notifyPickupDenied({ tenantId: T, eventId: "e", childId: "c1", personName: "x" })).toEqual({ sent: 0 });
    expect(await notifyIncidentAlert({ tenantId: T, kind: "PLAYGROUND", incidentId: "inc1", childId: "c1", type: "FALL", severity: "HIGH" })).toEqual({ sent: 0 });
    // incidencias: se listan como «Leve»; lo que necesita la 0022 explica qué falta y no cambia nada
    const svc = await import("@/lib/incidents/service");
    const list = await svc.listIncidents(T, ["PLAYGROUND", "DAYCARE"]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "inc1", kind: "PLAYGROUND", severity: "LOW", notifiedAt: null, revisions: 0, description: "se cayó del tobogán" });
    expect(await svc.saveDetail(T, owner, "PLAYGROUND", "inc1", { severity: "HIGH" })).toBe(false);
    await expect(svc.editDescription(T, owner, "PLAYGROUND", "inc1", "texto nuevo")).rejects.toThrow(/migración 0022/);
    await expect(svc.markParentNotified(T, owner, "PLAYGROUND", "inc1")).rejects.toThrow(/migración 0022/);
    await expect(svc.sendParentNotice(T, owner, "PLAYGROUND", "inc1")).rejects.toThrow(/migración 0022/);
    expect((await svc.listIncidents(T, ["PLAYGROUND"]))[0]!.description).toBe("se cayó del tobogán");
    const { expiredIds } = await import("@/lib/safety/validity");
    expect((await expiredIds(T, ["ap1"], "2099-01-01")).size).toBe(0);
  });

  it("al aplicar las migraciones TODO se activa solo, sin redeploy (la comprobación se renueva)", async () => {
    await applyMigrations(migDirs.filter((m) => m === "0022_pickup_incidents"));            // 0018–0021 ya se aplicaron en la prueba anterior
    const { __resetSchemaCache, schemaStatus, tableExists, ensureSchemaFlags } = await import("@/lib/db/schema");
    const { isLegacyModulesMode, tenantHasModule } = await import("@/lib/plans/modules");
    __resetSchemaCache();                                                               // en producción esto lo hace el paso de 30 s
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0023_events", "0024_import_batches", "0025_time_accounts", "0026_ludoteca_v2", "0027_catalog_recipes", "0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });          // faltan las Fases 6b, 6c y 7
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
    // Fase 6a: la reconstrucción de AutomationRule CONSERVÓ la regla existente y ahora admite las nuevas
    const kept = await raw.execute({ sql: `SELECT "enabled","templateName","params" FROM "AutomationRule" WHERE "id" = 'ar1'` });
    expect(kept.rows).toHaveLength(1);
    expect(Number(kept.rows[0]!.enabled)).toBe(1); expect(kept.rows[0]!.templateName).toBe("tpl_viva"); expect(JSON.parse(String(kept.rows[0]!.params))).toMatchObject({ windowMinutes: 7 });
    await raw.execute({ sql: `INSERT INTO "AutomationRule" ("id","tenantId","ruleKey","enabled","updatedAt") VALUES ('ar2',?,'INCIDENT_ALERT',1,?)`, args: [T, now] });
    await expect(raw.execute({ sql: `INSERT INTO "AutomationRule" ("id","tenantId","ruleKey","enabled","updatedAt") VALUES ('ar3',?,'NO_EXISTE',1,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "AutomationRule" ("id","tenantId","ruleKey","enabled","updatedAt") VALUES ('ar4',?,'TIME_ALERT',1,?)`, args: [T, now] })).rejects.toThrow(/UNIQUE/i);   // el índice único sobrevivió
    const { ruleSchemaReady } = await import("@/lib/automations/store");
    const { ruleDef } = await import("@/lib/automations/rules");
    expect(await ruleSchemaReady(ruleDef("INCIDENT_ALERT"))).toBe(true);
    // …y retiro e incidencias pasan a registrar de verdad
    const { recordPickupEvent } = await import("@/lib/safety/events");
    const evId = await recordPickupEvent({ tenantId: T, childId: "c1", source: "PLAYGROUND", refId: sessionId, outcome: "DENIED", personKind: "UNKNOWN", personName: "Alguien", note: "prueba", recordedById: owner });
    expect(evId).toBeTruthy();
    await expect(raw.execute({ sql: `UPDATE "PickupEvent" SET "note" = 'alterado' WHERE "id" = ?`, args: [evId!] })).rejects.toThrow(/inmutable/);
    const svc = await import("@/lib/incidents/service");
    expect(await svc.saveDetail(T, owner, "PLAYGROUND", "inc1", { severity: "HIGH" })).toBe(true);
    expect(await svc.editDescription(T, owner, "PLAYGROUND", "inc1", "se cayó del tobogán y se raspó")).toBe(true);
    const [after] = await svc.listIncidents(T, ["PLAYGROUND"]);
    expect(after).toMatchObject({ severity: "HIGH", revisions: 1, description: "se cayó del tobogán y se raspó" });
    await expect(raw.execute({ sql: `UPDATE "IncidentRevision" SET "previousDescription" = 'alterado'` })).rejects.toThrow(/inmutable/);
  });

  it("Fase 6b: con 0022 pero SIN la 0023 las reservas siguen funcionando (alta, edición, reprogramación, cierre) y lo nuevo explica qué falta", async () => {
    const { eventsReady, listCatalog, resolveSelection, addExtraLine, addCustomLine, removeLine, assignStaff, refundReservation, refundsBetween, eventDetail, kitStatus, updateReservation } = await import("@/lib/reservations/events");
    const { createReservation, confirmReservation, completeReservation } = await import("@/lib/reservations/service");
    expect(await eventsReady()).toBe(false);
    expect(await listCatalog(T)).toEqual({ packages: [], extras: [] });
    expect((await resolveSelection(T, { serviceType: "CUMPLEANOS", attendees: 10, startTime: "10:00", endTime: "12:00" })).lines).toEqual([]);      // sin selección no hace falta la migración
    await expect(resolveSelection(T, { serviceType: "CUMPLEANOS", attendees: 10, startTime: "10:00", endTime: "12:00", packageId: "x" })).rejects.toThrow(/migración 0023/);
    await raw.execute({ sql: `INSERT INTO "ReservationSpace" ("id","tenantId","name","capacity","isActive","createdAt") VALUES ('sp1',?,'Sala A',30,1,?)`, args: [T, now] });
    const date = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const a = await createReservation({ tenantId: T, userId: owner, serviceType: "CUMPLEANOS", spaceId: "sp1", contactName: "Contacto", contactPhone: "987654321", date, startTime: "10:00", endTime: "12:00", attendees: 10, totalAmountCents: 50000, advanceRequiredCents: 20000 });
    const b = await createReservation({ tenantId: T, userId: owner, serviceType: "CUMPLEANOS", spaceId: "sp1", contactName: "Otro", date, startTime: "14:00", endTime: "16:00", attendees: 10, totalAmountCents: 0, advanceRequiredCents: 0 });
    expect((await raw.execute({ sql: `SELECT "totalAmountCents" FROM "Reservation" WHERE id = ?`, args: [a] })).rows[0]!.totalAmountCents).toBe(50000);
    const edit = (id: string, over: object) => updateReservation({ tenantId: T, reservationId: id, date, startTime: "10:00", endTime: "12:00", attendees: 10, spaceId: "sp1", contactName: "Contacto", ...over });
    await expect(edit(b, { startTime: "11:00", endTime: "13:00", contactName: "Otro" })).rejects.toThrow(/ya está reservado/);        // el choque se detecta sin tablas nuevas
    expect(await edit(a, { attendees: 12, contactPhone: "999888777", notes: "cambio" })).toMatchObject({ moved: true, total: 50000 });     // sin líneas, el total manual se conserva
    expect(await edit(a, { attendees: 12, contactPhone: "999888777", notes: "otra nota" })).toMatchObject({ moved: false });
    await expect(addExtraLine(T, a, "x", 1)).rejects.toThrow(/migración 0023/);
    await expect(addCustomLine(T, a, "Cargo", 100)).rejects.toThrow(/migración 0023/);
    await expect(removeLine(T, a, "x")).rejects.toThrow(/migración 0023/);
    await expect(assignStaff(T, a, owner)).rejects.toThrow(/migración 0023/);
    await expect(refundReservation({ tenantId: T, userId: owner, reservationId: a, amountCents: 100, method: "EFECTIVO", reason: "motivo válido", idempotencyKey: "k-refund-0001" })).rejects.toThrow(/migración 0023/);
    expect((await refundsBetween(T, new Date(0), new Date())).totalCents).toBe(0);
    expect(await kitStatus(T, a)).toEqual([]);
    expect(await eventDetail(T, a)).toMatchObject({ ready: false, lines: [], staff: [], kits: [], refunds: [] });
    const { getReport } = await import("@/lib/reports/service");
    expect((await getReport(T, "2026-01-01", "2026-12-31", "MONTH")).income.refundsCents).toBe(0);
    // cierre: una reserva sin saldo se confirma y se completa sin tablas de kits
    await confirmReservation(T, b);
    expect(await completeReservation(T, b, owner)).toEqual({ shortages: [] });
    expect((await raw.execute({ sql: `SELECT status FROM "Reservation" WHERE id = ?`, args: [b] })).rows[0]!.status).toBe("COMPLETED");
    await expect(completeReservation(T, a, owner)).rejects.toThrow(/saldo pendiente/);
  });

  it("Fase 6b: al aplicar la 0023 TODO se activa sin redeploy, las reservas anteriores siguen válidas y las restricciones de las tablas nuevas protegen los importes", async () => {
    await applyMigrations(migDirs.filter((m) => m === "0023_events"));
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0024_import_batches", "0025_time_accounts", "0026_ludoteca_v2", "0027_catalog_recipes", "0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    const ev = await import("@/lib/reservations/events");
    expect(await ev.eventsReady()).toBe(true);
    const a = String((await raw.execute({ sql: `SELECT id FROM "Reservation" WHERE tenantId = ? AND contactName = 'Contacto'`, args: [T] })).rows[0]!.id);
    expect(await ev.eventDetail(T, a)).toMatchObject({ ready: true, lines: [] });
    // una reserva anterior (total manual) se convierte en una línea «Total acordado» al añadir un extra
    const pkgExtra = await ev.saveExtra(T, { name: "Show de burbujas", priceCents: 15000, unit: "FIXED", kit: [] });
    const r = await ev.addExtraLine(T, a, pkgExtra, 1);
    expect(r.total).toBe(65000);
    const lines = (await raw.execute({ sql: `SELECT name, totalCents FROM "ReservationLine" WHERE reservationId = ? ORDER BY totalCents DESC`, args: [a] })).rows.map((x) => [x.name, x.totalCents]);
    expect(lines).toEqual([["Total acordado", 50000], ["Show de burbujas", 15000]]);
    // la base impide importes incoherentes aunque el código falle
    await expect(raw.execute({ sql: `INSERT INTO "ReservationLine" ("id","tenantId","reservationId","kind","name","quantity","unitPriceCents","totalCents") VALUES ('l-bad',?,?,'EXTRA','x',2,100,999)`, args: [T, a] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "Refund" ("id","tenantId","reservationId","amountCents","method","reason","cashRegisterSessionId","createdById") VALUES ('r-bad',?,?,0,'EFECTIVO','motivo válido','s','u')`, args: [T, a] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "EventPackage" ("id","tenantId","name","serviceType","basePriceCents","advanceBp","updatedAt") VALUES ('p-bad',?,'x','CUMPLEANOS',100,10001,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
  });

  it("Fase 6c: con 0023 pero SIN la 0024 la importación explica qué falta y NADA falla; al aplicarla se activa sola", async () => {
    const svc = await import("@/lib/import/service");
    expect(await svc.importsReady()).toBe(false);
    expect(await svc.listBatches(T)).toEqual([]);
    expect(await svc.getPreview(T, "x")).toBeNull();
    await expect(svc.previewFamilies(T, owner, "f.csv", "apoderado,menor\nAna,Beto")).rejects.toThrow(/migración 0024/);
    await expect(svc.applyFamilies(T, "x")).rejects.toThrow(/migración 0024/);
    await expect(svc.undoFamilies(T, owner, "x")).rejects.toThrow(/migración 0024/);
    // el resto de Familias sigue igual: un alta manual no depende de la importación
    const { guardianIdentity } = await import("@/lib/portal/identity");
    expect(guardianIdentity({ dni: "40111222", phone: "987654321" })).toEqual({ dni: "40111222", phoneDigits: "987654321" });
    await applyMigrations(migDirs.filter((m) => m === "0024_import_batches"));
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0025_time_accounts", "0026_ludoteca_v2", "0027_catalog_recipes", "0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    expect(await svc.importsReady()).toBe(true);
    const id = await svc.previewFamilies(T, owner, "f.csv", "apoderado,menor\nAna Compat,Beto Compat");
    expect(await svc.applyFamilies(T, id)).toMatchObject({ newGuardians: 1, newChildren: 1 });
    expect(await svc.undoFamilies(T, owner, id)).toEqual({ guardians: 1, children: 1 });
    // las restricciones de las tablas nuevas protegen el estado del lote
    await expect(raw.execute({ sql: `INSERT INTO "ImportBatch" ("id","tenantId","status","fileName","createdById") VALUES ('b-bad',?,'APPLIED','x.csv','u')`, args: [T] })).rejects.toThrow(/CHECK/i);       // aplicado sin fecha de aplicación
    await expect(raw.execute({ sql: `INSERT INTO "ImportBatch" ("id","tenantId","status","fileName","createdById","appliedAt") VALUES ('b-bad2',?,'OTRO','x.csv','u',CURRENT_TIMESTAMP)`, args: [T] })).rejects.toThrow(/CHECK/i);
  });
  it("Fase 7: con 0024 pero SIN la 0025 el cobro, la pantalla en vivo y los consumos funcionan como siempre y lo nuevo explica qué falta; al aplicarla se activa solo", async () => {
    const { accountsReady, ACCOUNTS_HINT, openStandaloneAccount, sessionAccounts, listStandaloneAccounts } = await import("@/lib/accounts/service");
    const { getTimeSettings, saveTimeSettings, DEFAULT_TIME_SETTINGS } = await import("@/lib/playground/settings");
    const billing = await import("@/lib/billing/service");
    expect(await accountsReady()).toBe(false);
    expect(await getTimeSettings(T)).toEqual(DEFAULT_TIME_SETTINGS);                                   // aviso 5 min, sin gracia, con sonido
    await expect(saveTimeSettings(T, owner, { warningMinutes: 10, graceMinutes: 5 }, true)).rejects.toThrow(/MIGRATION_PENDING/);
    await expect(openStandaloneAccount({ tenantId: T, userId: owner, kind: "GROUP", label: "Mesa 1" })).rejects.toThrow(ACCOUNTS_HINT);
    await expect(billing.addSessionExtra({ tenantId: T, userId: owner, sessionId, description: "Foto", unitPriceCents: 500, quantity: 1 })).rejects.toThrow(/migración 0025/);
    expect((await sessionAccounts(T, [sessionId])).size).toBe(0);
    expect(await listStandaloneAccounts(T, "OPEN")).toEqual([]);
    // el consumo de siempre (sin cuenta) sigue descontando stock y apareciendo en el cobro
    const contracted = Number((await raw.execute({ sql: `SELECT contractedMinutes FROM "PlaygroundSession" WHERE id = ?`, args: [sessionId] })).rows[0]!.contractedMinutes);   // otras pruebas ya ampliaron la sesión
    const LATE = new Date(CHECK_IN.getTime() + (contracted + 15) * 60_000);                              // 15 min pasados del tiempo contratado
    const base = (await billing.quotePlayground(T, sessionId, LATE)).totalCents;                         // antes de cualquier consumo
    await raw.execute({ sql: `INSERT INTO "Product" ("id","tenantId","name","priceCents","stock","isActive","updatedAt") VALUES ('p-soda',?,'Gaseosa',350,10,1,?)`, args: [T, now] });
    await billing.addConsumption({ tenantId: T, userId: owner, sessionId, productId: "p-soda", quantity: 2 });
    expect(Number((await raw.execute(`SELECT stock FROM "Product" WHERE id = 'p-soda'`)).rows[0]!.stock)).toBe(8);
    expect((await billing.quotePlayground(T, sessionId, LATE)).totalCents).toBe(base + 2 * 350);
    // al aplicar la 0025 todo se activa sin redeploy
    await applyMigrations(migDirs.filter((m) => m === "0025_time_accounts"));
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0026_ludoteca_v2", "0027_catalog_recipes", "0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    expect(await accountsReady()).toBe(true);
    await saveTimeSettings(T, owner, { warningMinutes: 10, graceMinutes: 20 }, false);
    expect(await getTimeSettings(T)).toEqual({ warningMinutes: 10, graceMinutes: 20, soundEnabled: false, configured: true });
    // con 20 min de gracia, los 15 min excedidos de LATE (10 cobrables con la tolerancia por defecto de 5) no se cobran; el consumo anterior (sin cuenta) sigue cobrándose
    expect((await billing.quotePlayground(T, sessionId, LATE)).totalCents).toBe(base - 10 * 40 + 2 * 350);
    // el consumo nuevo va a la cuenta de la sesión
    await billing.addConsumption({ tenantId: T, userId: owner, sessionId, productId: "p-soda", quantity: 1 });
    expect((await billing.quotePlayground(T, sessionId, LATE)).totalCents).toBe(base - 10 * 40 + 3 * 350);
    expect(Number((await raw.execute(`SELECT COUNT(*) AS n FROM "AccountLine"`)).rows[0]!.n)).toBe(1);
    // la base protege las cuentas aunque el código falle: cargo incoherente, edición de un cargo y alta en una cuenta cerrada
    const acc = String((await raw.execute({ sql: `SELECT id FROM "Account" WHERE sessionId = ?`, args: [sessionId] })).rows[0]!.id);
    await expect(raw.execute({ sql: `INSERT INTO "AccountLine" ("id","tenantId","accountId","kind","description","quantity","unitPriceCents","totalCents","createdById") VALUES ('al-bad',?,?,'EXTRA','x y z',2,100,999,'u')`, args: [T, acc] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "AccountLine" SET "totalCents" = 1 WHERE "accountId" = ?`, args: [acc] })).rejects.toThrow(/no se edita/);
    await expect(raw.execute({ sql: `INSERT INTO "PlaygroundSettings" ("id","tenantId","warningMinutes","graceMinutes","updatedAt") VALUES ('ps-bad','t-x',0,0,?)`, args: [now] })).rejects.toThrow(/CHECK|FOREIGN/i);
    await raw.execute({ sql: `UPDATE "Account" SET "status" = 'CLOSED', "closedAt" = ? WHERE id = ?`, args: [now, acc] });
    await expect(raw.execute({ sql: `INSERT INTO "AccountLine" ("id","tenantId","accountId","kind","description","quantity","unitPriceCents","totalCents","createdById") VALUES ('al-late',?,?,'EXTRA','tarde x',1,100,100,'u')`, args: [T, acc] })).rejects.toThrow(/cerrada/);
    await expect(raw.execute({ sql: `UPDATE "Account" SET "status" = 'OPEN', "closedAt" = NULL WHERE id = ?`, args: [acc] })).rejects.toThrow(/cerrada/);
  });
  it("V2-1: con 0025 pero SIN la 0026 el cobro, el ingreso, el panel y la ocupación funcionan como siempre y lo nuevo explica qué falta; al aplicarla se activa solo", async () => {
    const cfg = await import("@/lib/playground/config");
    const tk = await import("@/lib/playground/tickets");
    const occ = await import("@/lib/playground/occupancy");
    const dash = await import("@/lib/dashboard/service");
    const billing = await import("@/lib/billing/service");
    const { DEFAULT_OVERAGE_RULE } = await import("@/lib/playground/overage");
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await cfg.ludotecaV2Ready()).toBe(false);
    expect(await cfg.getOverageRule(T)).toEqual(DEFAULT_OVERAGE_RULE);
    expect(await cfg.getTicketSettings(T)).toEqual(cfg.DEFAULT_TICKET_SETTINGS);
    expect((await cfg.getCapacityConfig(T)).ready).toBe(false);
    await expect(cfg.saveOverageRule(T, owner, DEFAULT_OVERAGE_RULE)).rejects.toThrow(/MIGRATION_PENDING/);
    await expect(cfg.saveCapacitySettings(T, owner, { mode: "WARN", ageMode: "OFF", alertPercent: 80 }, null)).rejects.toThrow(/MIGRATION_PENDING/);
    expect(await tk.ensureTicket(T, owner, sessionId)).toBeNull();
    expect(await tk.loadTicket(T, sessionId)).toBeNull();
    expect((await tk.ticketNumbers(T, [sessionId])).size).toBe(0);
    expect((await occ.sessionZoneNames(T, [sessionId])).size).toBe(0);
    // la ocupación y el panel principal siguen funcionando con el aforo general de siempre
    const o = await occ.getOccupancy(T);
    expect(o.zones).toEqual([]);
    expect(o.general.capacity).toBe(o.general.baseCapacity);
    const d = await dash.getDashboard(T, new Set(["playgroundEnding", "occupancy", "playgroundPresent"] as const));
    expect(d.ending?.items.length).toBeGreaterThan(0);
    expect(d.occupancy?.zones).toEqual([]);
    // el cobro sigue siendo por minuto, con la tarifa de siempre
    const contracted = Number((await raw.execute({ sql: `SELECT contractedMinutes FROM "PlaygroundSession" WHERE id = ?`, args: [sessionId] })).rows[0]!.contractedMinutes);
    const LATE = new Date(CHECK_IN.getTime() + (contracted + 50) * 60_000);                              // 50 min pasados; con 20 de gracia se cobran 30
    const before = await billing.quotePlayground(T, sessionId, LATE);
    const extraOf = (q: typeof before) => q.items.find((i) => i.kind === "EXTRA_MINUTES");
    expect(extraOf(before)).toMatchObject({ description: "Minutos excedidos", quantity: 30, unitPriceCents: 40, totalCents: 1200 });
    // al aplicar la 0026 todo se activa sin redeploy y el cobro no cambia mientras no haya una regla
    await applyMigrations(migDirs.filter((m) => m === "0026_ludoteca_v2"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0027_catalog_recipes", "0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    expect(await cfg.ludotecaV2Ready()).toBe(true);
    expect(extraOf(await billing.quotePlayground(T, sessionId, LATE))).toEqual(extraOf(before));
    // regla por bloque: 30 min netos = 2 bloques de 15 min a S/ 5,00
    await cfg.saveOverageRule(T, owner, { mode: "PER_BLOCK", blockMinutes: 15, blockPriceCents: 500, rounding: "UP" });
    const blocks = await billing.quotePlayground(T, sessionId, LATE);
    expect(extraOf(blocks)).toMatchObject({ description: "Bloques de 15 min excedidos", quantity: 2, unitPriceCents: 500, totalCents: 1000 });
    expect(blocks.totalCents).toBe(before.totalCents - 1200 + 1000);
    // ticket de una sesión que ingresó antes de la migración: se emite a pedido y es idempotente
    const n = await tk.ensureTicket(T, owner, sessionId);
    expect(n).toBe(1);
    expect(await tk.ensureTicket(T, owner, sessionId)).toBe(1);
    expect((await tk.loadTicket(T, sessionId))?.view.terms.conditions.join(" ")).toContain("Tiempo adicional");
    // la base protege estas tablas aunque el código falle
    await expect(raw.execute({ sql: `UPDATE "PlaygroundTicket" SET "number" = 99 WHERE "sessionId" = ?`, args: [sessionId] })).rejects.toThrow(/no se edita/);
    await raw.execute({ sql: `UPDATE "PlaygroundTicket" SET "printCount" = 1 WHERE "sessionId" = ?`, args: [sessionId] });     // la reimpresión sí se cuenta
    await expect(raw.execute({ sql: `INSERT INTO "PlayZone" ("id","tenantId","name","capacity","updatedAt") VALUES ('z-bad',?,'Z',-1,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "PlayZone" ("id","tenantId","name","capacity","minAgeMonths","maxAgeMonths","updatedAt") VALUES ('z-bad2',?,'Z2',5,60,12,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await raw.execute({ sql: `INSERT INTO "PlayZone" ("id","tenantId","name","capacity","updatedAt") VALUES ('z-ok',?,'Zona uno',5,?)`, args: [T, now] });
    await expect(raw.execute({ sql: `INSERT INTO "PlayZone" ("id","tenantId","name","capacity","updatedAt") VALUES ('z-dup',?,'Zona uno',5,?)`, args: [T, now] })).rejects.toThrow(/UNIQUE/i);
    await expect(raw.execute({ sql: `INSERT INTO "PlayCapacityRule" ("id","tenantId","label","startMinute","endMinute","capacity","updatedAt") VALUES ('r-bad',?,'R',600,600,5,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "PlayCapacityException" ("id","tenantId","childId","kind","reason","occupancy","capacity","authorizedById") VALUES ('e-bad',?,'c','AGE','no',1,1,'u')`, args: [T] })).rejects.toThrow(/CHECK/i);
    await raw.execute({ sql: `INSERT INTO "PlayCapacityException" ("id","tenantId","childId","kind","reason","occupancy","capacity","authorizedById") VALUES ('e-ok',?,'c','GENERAL_FULL','Hermano del cumpleañero',51,50,'u')`, args: [T] });
    await expect(raw.execute(`UPDATE "PlayCapacityException" SET "reason" = 'otra cosa distinta' WHERE id = 'e-ok'`)).rejects.toThrow(/no se edita/);
    await expect(raw.execute({ sql: `INSERT INTO "PlaygroundTicketSettings" ("id","tenantId","paperMm","updatedAt") VALUES ('ts-bad',?,70,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
  });
  it("V2-2: con 0026 pero SIN la 0027 el inventario, las ventas y los cobros funcionan como siempre y lo nuevo explica qué falta; al aplicarla se activa solo", async () => {
    const cat = await import("@/lib/inventory/catalog");
    const rec = await import("@/lib/inventory/recipes");
    const pur = await import("@/lib/inventory/purchases");
    const mov = await import("@/lib/inventory/movements");
    const ledger = await import("@/lib/inventory/ledger");
    const billing = await import("@/lib/billing/service");
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await ledger.inventoryReady()).toBe(false);
    // catálogo: los productos de siempre, con valores por defecto
    await raw.execute({ sql: `INSERT INTO "Product" ("id","tenantId","name","priceCents","stock","minStock","isActive","updatedAt") VALUES ('p-v2a',?,'Galleta',250,10,12,1,?)`, args: [T, now] });
    const before = await cat.loadCatalog(T);
    expect(before.ready).toBe(false);
    const galleta = before.rows.find((r) => r.id === "p-v2a")!;
    expect(galleta).toMatchObject({ kind: "FINISHED", sellable: true, stockMode: "OWN", availability: "AVAILABLE", configured: false, low: true });
    expect(galleta.effective.state).toBe("AVAILABLE");
    expect((await cat.posProducts(T)).some((p) => p.id === "p-v2a")).toBe(true);                         // sigue apareciendo en el punto de venta
    expect(cat.lowStock(before.rows).map((r) => r.id)).toContain("p-v2a");
    // lo nuevo explica qué falta
    await expect(cat.createProduct(T, owner, { name: "X", sku: null, unit: "unidad", priceCents: 100, minStock: 0, isActive: true, kind: "FINISHED", sellable: true, categoryId: null, description: null, unitCostMilli: null, availability: "AVAILABLE", availabilityUntil: null, availabilityNote: null })).rejects.toThrow(/MIGRATION_PENDING/);
    await expect(rec.saveRecipe(T, owner, "p-v2a", [{ ingredientId: "x", quantity: 1 }], null, true)).rejects.toThrow(/MIGRATION_PENDING/);
    await expect(pur.registerPurchase({ tenantId: T, userId: owner, supplierId: null, reference: null, notes: null, idempotencyKey: "k", lines: [{ productId: "p-v2a", quantity: 1, unitCostMilli: 1 }] })).rejects.toThrow(/MIGRATION_PENDING/);
    expect(await rec.getRecipe(T, "p-v2a")).toBeNull();
    expect(await pur.listPurchases(T)).toEqual([]);
    // el movimiento manual y el listado siguen como siempre (sin tipo)
    await mov.registerManualMovement({ tenantId: T, userId: owner, productId: "p-v2a", kind: "ENTRY", type: "IN", quantity: 5, reason: null });
    expect((await mov.listMovements(T, { productId: "p-v2a" }))[0]).toMatchObject({ kind: null, type: "IN", quantity: 5, stockAfter: 15 });
    // una venta POS de siempre descuenta stock y deja su movimiento
    if (!(await billing.getOpenSession(T))) await billing.openCashSession(T, owner, 1000);
    const sale = await billing.posSale({ tenantId: T, userId: owner, lines: [{ productId: "p-v2a", quantity: 3 }], pay: { first: "EFECTIVO", firstAmountCents: null }, idempotencyKey: "v2-pos-1" });
    expect(sale.totalCents).toBe(750);
    expect(Number((await raw.execute(`SELECT stock FROM "Product" WHERE id = 'p-v2a'`)).rows[0]!.stock)).toBe(12);
    // al aplicar la 0027 todo se activa sin redeploy y lo anterior sigue igual
    await applyMigrations(migDirs.filter((m) => m === "0027_catalog_recipes"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0028_pos_caja", "0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    expect(await ledger.inventoryReady()).toBe(true);
    expect((await cat.loadCatalog(T)).ready).toBe(true);
    const id = await cat.createProduct(T, owner, { name: "Alfajor", sku: "ALF-1", unit: "unidad", priceCents: 400, minStock: 2, isActive: true, kind: "FINISHED", sellable: true, categoryId: null, description: null, unitCostMilli: 150000, availability: "AVAILABLE", availabilityUntil: null, availabilityNote: null });
    expect((await cat.loadCatalog(T)).rows.find((r) => r.id === id)).toMatchObject({ costCents: 150, configured: true });
    // los movimientos y ventas anteriores a la 0027 siguen listándose (sin tipo) y las nuevas llevan tipo
    const moves = await mov.listMovements(T, { productId: "p-v2a" });
    expect(moves.some((m) => m.kind === null)).toBe(true);
    await billing.posSale({ tenantId: T, userId: owner, lines: [{ productId: "p-v2a", quantity: 1 }], pay: { first: "EFECTIVO", firstAmountCents: null }, idempotencyKey: "v2-pos-2" });
    expect((await mov.listMovements(T, { productId: "p-v2a" }))[0]).toMatchObject({ kind: "SALE", type: "OUT", sourceType: "SALE" });
    // la base protege las tablas nuevas aunque el código falle
    await expect(raw.execute({ sql: `INSERT INTO "ProductDetail" ("id","tenantId","productId","kind","updatedAt") VALUES ('pd-bad',?,'p-v2a','OTRO',?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "ProductDetail" ("id","tenantId","productId","availability","updatedAt") VALUES ('pd-bad2',?,'p-v2a','VENDIDO',?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "ProductDetail" ("id","tenantId","productId","unitCostMilli","updatedAt") VALUES ('pd-bad3',?,'p-v2a',-5,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "ProductDetail" ("id","tenantId","productId","updatedAt") VALUES ('pd-bad4',?,'no-existe',?)`, args: [T, now] })).rejects.toThrow(/FOREIGN KEY/i);
    await expect(raw.execute({ sql: `INSERT INTO "ProductCategory" ("id","tenantId","name","updatedAt") VALUES ('pc-bad',?,'   ',?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "StockMovementDetail" ("id","tenantId","movementId","kind") VALUES ('smd-bad',?,'x','VENTA')`, args: [T] })).rejects.toThrow(/CHECK|FOREIGN/i);
    await expect(raw.execute({ sql: `INSERT INTO "StockConsumption" ("id","tenantId","sourceType","sourceId","productId","ingredientId","quantity","movementId") VALUES ('sc-bad',?,'SALE','s','p-v2a','p-v2a',0,'m')`, args: [T] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "Purchase" ("id","tenantId","totalCents","createdById") VALUES ('pu-bad',?,-1,'u')`, args: [T] })).rejects.toThrow(/CHECK/i);
  });
  it("V2-3: con 0027 pero SIN la 0028 las ventas, la caja y las cuentas funcionan como siempre y lo nuevo explica qué falta; al aplicarla se activa solo", async () => {
    const billing = await import("@/lib/billing/service");
    const pos = await import("@/lib/pos/payments");
    const tables = await import("@/lib/pos/tables");
    const orders = await import("@/lib/pos/orders");
    const drawer = await import("@/lib/pos/drawer");
    const rep = await import("@/lib/pos/report");
    const acc = await import("@/lib/accounts/service");
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await pos.posReady()).toBe(false);
    if (!(await billing.getOpenSession(T))) await billing.openCashSession(T, owner, 1000);
    // métodos de pago: rigen los de siempre más Yape y Plin por separado; configurar explica qué falta
    expect((await pos.listMethods(T)).map((m) => m.code)).toEqual(["EFECTIVO", "YAPE", "PLIN", "TARJETA", "TRANSFERENCIA"]);
    await expect(pos.saveMethod(T, owner, { code: "LINK", label: "Link", base: "TARJETA", requiresReference: false, isActive: true })).rejects.toThrow(/migración 0028/);
    // una venta de siempre se cobra igual y no escribe nada nuevo
    await raw.execute({ sql: `INSERT INTO "Product" ("id","tenantId","name","priceCents","stock","minStock","isActive","updatedAt") VALUES ('p-v3a',?,'Jugo',300,20,0,1,?)`, args: [T, now] });
    const s1 = await billing.posSale({ tenantId: T, userId: owner, lines: [{ productId: "p-v3a", quantity: 2 }], pay: { first: "EFECTIVO", firstAmountCents: null }, idempotencyKey: "v3-pos-1" });
    expect(s1.totalCents).toBe(600);
    // el cobro con métodos configurables funciona también (los de siempre y Yape/Plin son los de fábrica) pero sin detalle guardado
    const s2 = await billing.posSale({ tenantId: T, userId: owner, lines: [{ productId: "p-v3a", quantity: 1 }], pay: { first: "EFECTIVO", firstAmountCents: null, lines: [{ code: "YAPE", amountCents: 100 }, { code: "PLIN", amountCents: null }] }, idempotencyKey: "v3-pos-2" });
    expect(Number((await raw.execute({ sql: `SELECT "yapePlinCents" AS y FROM "Sale" WHERE id = ?`, args: [s2.saleId] })).rows[0]!.y)).toBe(300);
    // cierre del turno con la fórmula de siempre (sin ingresos ni retiros)
    expect(await drawer.movementsNet((await import("@/lib/db")).db as never, T, "x")).toEqual({ depositsCents: 0, withdrawalsCents: 0, netCents: 0 });
    // lo nuevo explica qué falta en lugar de romper
    await expect(tables.saveTable(T, owner, { name: "M1", zone: null, capacity: 4, posX: 1, posY: 1, shape: "SQUARE" })).rejects.toThrow(/migración 0028/);
    await expect(orders.createOrder({ tenantId: T, userId: owner, service: { kind: "COUNTER" }, items: [{ productId: "p-v3a", quantity: 1 }], idempotencyKey: "v3-order-1" })).rejects.toThrow(/migración 0028/);
    await expect(drawer.registerCashMovement({ tenantId: T, userId: owner, authorizedById: owner, type: "WITHDRAWAL", amountCents: 100, reason: "Retiro", idempotencyKey: "v3-mv-1" })).rejects.toThrow(/migración 0028/);
    await expect(drawer.refundSale({ tenantId: T, userId: owner, authorizedById: owner, saleId: s1.saleId, methodCode: "EFECTIVO", amountCents: 100, reason: "Prueba", idempotencyKey: "v3-rf-1" })).rejects.toThrow(/migración 0028/);
    expect(await tables.listTables(T)).toEqual([]);
    expect(await orders.kitchenBoard(T)).toEqual([]);
    // el reporte por áreas reparte las ventas de antes con la misma regla (no tienen reparto guardado)
    const day = (await import("@/lib/utils/date")).limaDate();
    const r0 = await rep.areaReport(T, day, day);
    expect(r0.salesCents).toBeGreaterThan(0);
    expect(r0.areas.reduce((n, a) => n + a.salesCents, 0)).toBe(r0.salesCents);
    expect(r0.methods.reduce((n, m) => n + m.cents, 0)).toBe(r0.salesCents);
    // cuentas de apoderado y grupo: como siempre
    const gid = await acc.openStandaloneAccount({ tenantId: T, userId: owner, kind: "GROUP", label: "Grupo antiguo" });
    expect((await acc.listStandaloneAccounts(T, "OPEN")).map((a) => a.id)).toContain(gid);
    // al aplicar la 0028 todo se activa sin redeploy y lo anterior sigue igual
    await applyMigrations(migDirs.filter((m) => m === "0028_pos_caja"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0029_memberships", "0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    expect(await pos.posReady()).toBe(true);
    expect((await acc.listStandaloneAccounts(T, "OPEN")).map((a) => a.id)).toContain(gid);              // la cuenta anterior sigue en su lista
    const tid = await tables.saveTable(T, owner, { name: "M1", zone: null, capacity: 4, posX: 1, posY: 1, shape: "SQUARE" });
    const o = await orders.createOrder({ tenantId: T, userId: owner, service: { kind: "TABLE", tableId: tid }, items: [{ productId: "p-v3a", quantity: 2 }], idempotencyKey: "v3-order-2" });
    expect(o.number).toBe(1);
    const sale = await (await import("@/lib/pos/tabs")).settleTab({ tenantId: T, userId: owner, accountId: o.accountId, idempotencyKey: "v3-settle-1", pay: { first: "EFECTIVO", firstAmountCents: null, lines: [{ code: "PLIN", amountCents: null }] } });
    expect(Number((await raw.execute({ sql: `SELECT COUNT(*) AS n FROM "SalePayment" WHERE "saleId" = ? AND "methodCode" = 'PLIN'`, args: [sale.saleId] })).rows[0]!.n)).toBe(1);
    expect(Number((await raw.execute({ sql: `SELECT "amountCents" AS a FROM "SaleArea" WHERE "saleId" = ? AND "areaKey" = 'CAFETERIA'`, args: [sale.saleId] })).rows[0]!.a)).toBe(600);
    // el reporte sigue sumando: ventas de antes (repartidas con la regla) y de ahora (repartidas al vender)
    const r1 = await rep.areaReport(T, day, day);
    expect(r1.salesCents).toBe(r0.salesCents + 600); expect(r1.areas.reduce((n, a) => n + a.salesCents, 0)).toBe(r1.salesCents);
    // la base protege las tablas nuevas aunque el código falle
    await expect(raw.execute({ sql: `INSERT INTO "PaymentMethodConfig" ("id","tenantId","code","label","base","updatedAt") VALUES ('pm-bad',?,'x','Mal','EFECTIVO',?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "PaymentMethodConfig" ("id","tenantId","code","label","base","updatedAt") VALUES ('pm-bad2',?,'OK','Mal','OTRO',?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "SaleArea" ("id","tenantId","saleId","areaKey","amountCents") VALUES ('sa-bad',?,?,'SPA',1)`, args: [T, sale.saleId] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "SalePayment" ("id","tenantId","saleId","methodCode","methodLabel","base","amountCents") VALUES ('sp-bad',?,?,'X','X','EFECTIVO',0)`, args: [T, sale.saleId] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "DiningTable" ("id","tenantId","name","capacity","updatedAt") VALUES ('dt-bad',?,'M2',0,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "DiningTable" ("id","tenantId","name","updatedAt") VALUES ('dt-dup',?,'M1',?)`, args: [T, now] })).rejects.toThrow(/UNIQUE/i);
    await expect(raw.execute({ sql: `INSERT INTO "PosOrder" ("id","tenantId","number","accountId","status","updatedAt") VALUES ('po-bad',?,9,?,'COCINANDO',?)`, args: [T, o.accountId, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "PosOrder" ("id","tenantId","number","accountId","status","updatedAt") VALUES ('po-bad2',?,9,?,'CANCELLED',?)`, args: [T, o.accountId, now] })).rejects.toThrow(/CHECK/i);          // cancelar exige motivo
    await expect(raw.execute({ sql: `INSERT INTO "PosOrder" ("id","tenantId","number","accountId","updatedAt") VALUES ('po-dup',?,1,?,?)`, args: [T, o.accountId, now] })).rejects.toThrow(/UNIQUE/i);                  // número repetido
    await expect(raw.execute({ sql: `INSERT INTO "TabInfo" ("id","tenantId","accountId","serviceKind","updatedAt") VALUES ('ti-bad',?,?,'TABLE',?)`, args: [T, o.accountId, now] })).rejects.toThrow(/CHECK|UNIQUE/i);
    await expect(raw.execute({ sql: `UPDATE "PosOrderItem" SET "quantity" = 99 WHERE "orderId" = ?`, args: [o.orderId] })).rejects.toThrow(/no se edita/);
    await expect(raw.execute({ sql: `INSERT INTO "CashMovement" ("id","tenantId","cashRegisterSessionId","type","amountCents","reason","createdById") VALUES ('cm-bad',?,'x','DEPOSIT',0,'Motivo',?)`, args: [T, owner] })).rejects.toThrow(/CHECK|FOREIGN/i);
    await expect(raw.execute({ sql: `INSERT INTO "SaleRefund" ("id","tenantId","saleId","cashRegisterSessionId","base","methodCode","amountCents","reason","authorizedById","createdById") VALUES ('sr-bad',?,?,'x','EFECTIVO','EFECTIVO',-1,'Motivo',?,?)`, args: [T, sale.saleId, owner, owner] })).rejects.toThrow(/CHECK|FOREIGN/i);
    // el disparador de movimiento de cargos sigue protegiendo el resto del cargo
    await expect(raw.execute(`UPDATE "AccountLine" SET "quantity" = 77 WHERE rowid = (SELECT MIN(rowid) FROM "AccountLine")`)).rejects.toThrow(/no se edita|cerrada/);
  });
  it("V2-4: con 0028 pero SIN la 0029 el cobro de ludoteca, la lista y la pantalla en vivo funcionan como siempre y lo nuevo explica qué falta; al aplicarla se activa solo", async () => {
    const billing = await import("@/lib/billing/service");
    const mem = await import("@/lib/memberships/service");
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await mem.membershipsReady()).toBe(false);
    // el cobro de ludoteca (cotización) no cambia y no consulta tablas inexistentes
    await raw.execute({ sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES ('c-v4',?, 'Niño v4',?)`, args: [T, now] });
    await raw.execute({ sql: `INSERT INTO "PlaygroundSession" ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById") VALUES ('s-v4',?,'c-v4','r1','v4','OPEN',?,60,2000,50,?)`, args: [T, new Date(Date.now() - 50 * 60_000).toISOString(), owner] });
    const q = await billing.quotePlayground(T, "s-v4");
    expect(q.items.map((i) => i.kind)).toEqual(["BASE_RATE"]); expect(q.membership ?? null).toBeNull();
    // lo nuevo explica qué falta o se ve vacío
    expect(await mem.listPlans(T)).toEqual([]); expect(await mem.listRewards(T)).toEqual([]); expect(await mem.listRules(T)).toEqual([]);
    expect((await mem.listMemberships(T)).ready).toBe(false);
    expect((await mem.activeMembershipsFor(T, ["c-v4"])).size).toBe(0);
    expect(await mem.frequentCustomers(T)).toBeDefined();
    await expect(mem.savePlan(T, owner, null, { name: "X", kind: "CUSTOM", price: "10", durationDays: "30", visitsIncluded: "", hoursIncluded: "", minutesPerVisit: "", productCredit: "", discountPercent: "0", maxChildren: "1", weekdays: "", benefits: "", restrictions: "" })).rejects.toThrow(/migración 0029/);
    await expect(mem.sellMembership({ tenantId: T, userId: owner, planId: "p", childIds: ["c-v4"], pay: null, idempotencyKey: "k" })).rejects.toThrow(/migración 0029/);
    await expect(mem.redeemReward({ tenantId: T, userId: owner, rewardId: "r", guardianId: "g", idempotencyKey: "k" })).rejects.toThrow(/migración 0029/);
    // al aplicar la 0029 todo se activa sin redeploy y lo anterior sigue igual
    await applyMigrations(migDirs.filter((m) => m === "0029_memberships"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0030_workshops", "0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    expect(await mem.membershipsReady()).toBe(true);
    const planId = await mem.savePlan(T, owner, null, { name: "Mensual", kind: "MONTHLY", price: "100", durationDays: "30", visitsIncluded: "", hoursIncluded: "", minutesPerVisit: "", productCredit: "", discountPercent: "0", maxChildren: "1", weekdays: "", benefits: "", restrictions: "" });
    const sold = await mem.sellMembership({ tenantId: T, userId: owner, planId, childIds: ["c-v4"], pay: { first: "EFECTIVO", firstAmountCents: null }, idempotencyKey: "v4-sell-1" });
    expect(sold.saleId).toBeTruthy();
    const q2 = await billing.quotePlayground(T, "s-v4");
    expect(q2.totalCents).toBe(0); expect(q2.membership).toMatchObject({ id: sold.membershipId });
    // la base protege las tablas nuevas aunque el código falle
    await expect(raw.execute({ sql: `INSERT INTO "MembershipPlan" ("id","tenantId","name","kind","priceCents","discountPercent","updatedAt") VALUES ('mp-bad',?,'Mal','CUSTOM',100,101,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "MembershipPlan" ("id","tenantId","name","kind","priceCents","weekdays","updatedAt") VALUES ('mp-bad2',?,'Mal2','CUSTOM',100,'9',?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "MembershipPlan" ("id","tenantId","name","kind","priceCents","updatedAt") VALUES ('mp-bad3',?,'Mal3','OTRO',100,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "Membership" SET "visitsLeft" = -1 WHERE id = ?`, args: [sold.membershipId] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "MembershipLedger" SET "note" = 'x' WHERE "membershipId" = ?`, args: [sold.membershipId] })).rejects.toThrow(/no se edita/);
    await expect(raw.execute({ sql: `INSERT INTO "LoyaltyReward" ("id","tenantId","name","pointsCost","kind","value","updatedAt") VALUES ('lr-bad',?,'R',10,'COUPON_PERCENT',101,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "FrequencyRule" ("id","tenantId","name","visitsRequired","windowDays","discountPercent","updatedAt") VALUES ('fr-bad',?,'F',0,30,10,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
  });
  it("V2-5: con 0029 pero SIN la 0030 el sistema funciona como siempre y los talleres explican qué falta; al aplicarla se activan solos", async () => {
    const ws = await import("@/lib/workshops/service");
    const billing = await import("@/lib/billing/service");
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await ws.workshopsReady()).toBe(false);
    const viewer = { id: owner, role: "OWNER" };
    expect(await ws.listWorkshops(T, viewer)).toEqual([]); expect(await ws.sessionsBetween(T, viewer, "2026-01-01", "2026-12-31")).toEqual([]);
    expect(await ws.workshopDetail(T, viewer, "x")).toBeNull(); expect(await ws.sessionRoster(T, viewer, "x")).toBeNull(); expect(await ws.childHistory(T, viewer, "c1")).toBeNull(); expect(await ws.listSlots(T, "x")).toEqual([]);
    const form = { name: "Arte", category: "ARTE", minAgeYears: "", maxAgeYears: "", capacity: "5", durationMinutes: "60", price: "40", dropInPrice: "", description: "", objectives: "", materials: "", responsibleName: "", responsibleUserId: "" };
    await expect(ws.saveWorkshop(T, owner, null, form)).rejects.toThrow(/migración 0030/);
    await expect(ws.enrollChild({ tenantId: T, userId: owner, workshopId: "w", childId: "c1", pay: null, idempotencyKey: "k" })).rejects.toThrow(/migración 0030/);
    // una venta de siempre sigue funcionando
    if (!(await billing.getOpenSession(T))) await billing.openCashSession(T, owner, 1000);
    // al aplicar la 0030 todo se activa sin redeploy
    await applyMigrations(migDirs.filter((m) => m === "0030_workshops"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0031_menu_qr", "0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    const wid = await ws.saveWorkshop(T, owner, null, form);
    const kid = await ws.findChildren(T, "Niño v4");
    expect(kid.length).toBe(1);
    const e = await ws.enrollChild({ tenantId: T, userId: owner, workshopId: wid, childId: kid[0]!.id, pay: { first: "EFECTIVO", firstAmountCents: null }, idempotencyKey: "v5-enroll-1" });
    expect(e).toMatchObject({ status: "ACTIVE" }); expect(e.saleId).toBeTruthy();
    expect(Number((await raw.execute({ sql: `SELECT "amountCents" AS a FROM "SaleArea" WHERE "saleId" = ? AND "areaKey" = 'TALLERES'`, args: [e.saleId!] })).rows[0]!.a)).toBe(4000);
    // la base protege las tablas nuevas aunque el código falle
    await expect(raw.execute({ sql: `INSERT INTO "Workshop" ("id","tenantId","name","capacity","updatedAt") VALUES ('w-bad',?,'Malo',0,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "Workshop" ("id","tenantId","name","category","updatedAt") VALUES ('w-bad2',?,'Malo2','BAILE',?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "Workshop" ("id","tenantId","name","minAgeMonths","maxAgeMonths","updatedAt") VALUES ('w-bad3',?,'Malo3',60,12,?)`, args: [T, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "WorkshopSlot" ("id","tenantId","workshopId","weekday","startTime") VALUES ('sl-bad',?,?,7,'10:00')`, args: [T, wid] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "WorkshopSession" ("id","tenantId","workshopId","date","startTime","endTime","capacity","updatedAt") VALUES ('ss-bad',?,?,'2026-12-20','11:00','10:00',5,?)`, args: [T, wid, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "WorkshopSession" ("id","tenantId","workshopId","date","startTime","endTime","capacity","status","updatedAt") VALUES ('ss-bad2',?,?,'2026-12-20','10:00','11:00',5,'CANCELLED',?)`, args: [T, wid, now] })).rejects.toThrow(/CHECK/i);   // cancelar exige motivo
    await expect(raw.execute({ sql: `INSERT INTO "WorkshopEnrollment" ("id","tenantId","workshopId","childId","status","createdById","updatedAt") VALUES ('we-dup',?,?,?,'WAITLIST',?,?)`, args: [T, wid, kid[0]!.id, owner, now] })).rejects.toThrow(/UNIQUE/i);       // ya está inscrito
    await expect(raw.execute({ sql: `INSERT INTO "WorkshopEnrollment" ("id","tenantId","workshopId","childId","status","payStatus","priceCents","createdById","updatedAt") VALUES ('we-bad',?,?,?,'CANCELLED','PAID',100,?,?)`, args: [T, wid, "c1", owner, now] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `INSERT INTO "WorkshopProgress" ("id","tenantId","workshopId","childId","rating","note","createdById") VALUES ('wp-bad',?,?,?,9,'Nota válida',?)`, args: [T, wid, kid[0]!.id, owner] })).rejects.toThrow(/CHECK/i);
  });
  it("V2-6: con 0030 pero SIN la 0031 los pedidos, la cocina y las cuentas funcionan como siempre y la carta explica qué falta; al aplicarla se activa sola", async () => {
    const menu = await import("@/lib/menu/service");
    const orders = await import("@/lib/pos/orders");
    const tabs = await import("@/lib/pos/tabs");
    const tables = await import("@/lib/pos/tables");
    const acc = await import("@/lib/accounts/service");
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await menu.menuReady()).toBe(false);
    expect(await menu.publicMenu("cualquier-carta")).toBeNull(); expect(await menu.getSettings(T)).toBeNull(); expect(await menu.listMenuProducts(T)).toEqual([]); expect(await menu.pendingQrOrders(T)).toEqual([]); expect(await menu.loadProduct(T, "x")).toBeNull();
    const base = { slug: "mi-carta", enabled: true, title: "", tagline: "", primaryColor: "#0f766e", accentColor: "#f59e0b", orderingEnabled: false, takeawayEnabled: true, contactPhone: "", note: "" };
    await expect(menu.saveSettings(T, owner, base)).rejects.toThrow(/migración 0031/);
    await expect(menu.placeQrOrder({ slug: "mi-carta", items: [{ productId: "p", quantity: 1, selections: [] }], customerName: "Ana", phone: "987654321", notes: "", idempotencyKey: "abcdefgh1" })).rejects.toThrow(/carta no está disponible/);
    const { seedDemoMenu } = await import("@/lib/menu/demo");
    await expect(seedDemoMenu(T, owner)).rejects.toThrow(/migración 0031/);
    // una comanda normal se confirma, se cobra y se anula como siempre (sin consultar las tablas de opciones)
    await raw.execute({ sql: `INSERT INTO "Product" ("id","tenantId","name","priceCents","stock","minStock","isActive","updatedAt") VALUES ('p-v6a',?,'Chicha',400,30,0,1,?)`, args: [T, now] });
    if (!(await (await import("@/lib/billing/service")).getOpenSession(T))) await (await import("@/lib/billing/service")).openCashSession(T, owner, 1000);
    const t = await tables.saveTable(T, owner, { name: "V6", zone: null, capacity: 2, posX: 5, posY: 5, shape: "SQUARE" });
    const o = await orders.createOrder({ tenantId: T, userId: owner, service: { kind: "TABLE", tableId: t }, items: [{ productId: "p-v6a", quantity: 2 }], idempotencyKey: "v6-order-1" });
    expect((await orders.kitchenBoard(T)).find((c) => c.id === o.orderId)?.items[0]).toMatchObject({ quantity: 2, options: [] });
    const d = (await tabs.tabDetail(T, o.accountId))!;
    await acc.voidAccountLine({ tenantId: T, userId: owner, lineId: d.lines[0]!.id, reason: "Prueba de anulación" });
    expect(Number((await raw.execute(`SELECT stock FROM "Product" WHERE id = 'p-v6a'`)).rows[0]!.stock)).toBe(30);
    // al aplicar la 0031 todo se activa sin redeploy y lo anterior sigue igual
    await applyMigrations(migDirs.filter((m) => m === "0031_menu_qr"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0032_menu_templates", "0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    expect(await menu.menuReady()).toBe(true);
    await menu.saveSettings(T, owner, { ...base, orderingEnabled: true });
    // la carta exige el módulo «Cafetería y comandas»: sin él no existe públicamente
    expect((await menu.publicMenu("mi-carta"))).toBeNull();
    await raw.execute({ sql: `UPDATE "Tenant" SET "modules" = ? WHERE id = ?`, args: [JSON.stringify(["PLAYGROUND", "INVENTORY", "POS"]), T] });
    expect((await menu.publicMenu("mi-carta"))?.items).toEqual([]);
    const demo = await seedDemoMenu(T, owner);
    expect(demo.created.length).toBe(5); expect(demo.skipped).toEqual(["Malteada armable", "Postre armable", "Bebida especial"]);      // con la 0031 sola, malteada, postre y bebida esperan a la 0032
    expect((await menu.publicMenu("mi-carta"))!.items.length).toBe(5);
    const first = (await raw.execute({ sql: `SELECT "id","productId" FROM "MenuProduct" WHERE "tenantId" = ? ORDER BY "id"`, args: [T] })).rows.map((r) => `${r.id}:${r.productId}`);
    const pid = String((await raw.execute({ sql: `SELECT "productId" FROM "MenuProduct" WHERE "tenantId" = ? LIMIT 1`, args: [T] })).rows[0]!.productId);
    await expect(menu.saveMenuProduct(T, owner, pid, { visible: true, featured: false, template: "SHAKE", allowHalves: false, promoLabel: "", promoPrice: "" })).rejects.toThrow(/migración 0032/);   // aviso claro, no un error de base de datos
    await menu.saveMenuProduct(T, owner, pid, { visible: true, featured: false, template: "BURGER", allowHalves: false, promoLabel: "", promoPrice: "" });
    // al aplicar la 0032 las filas existentes se conservan idénticas y las plantillas nuevas se activan sin redeploy
    await applyMigrations(migDirs.filter((m) => m === "0032_menu_templates"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });          // solo falta la 0033 (V2-8)
    expect((await raw.execute({ sql: `SELECT "id","productId" FROM "MenuProduct" WHERE "tenantId" = ? ORDER BY "id"`, args: [T] })).rows.map((r) => `${r.id}:${r.productId}`)).toEqual(first);
    await menu.saveMenuProduct(T, owner, pid, { visible: true, featured: false, template: "SHAKE", allowHalves: false, promoLabel: "", promoPrice: "" });
    await menu.saveMenuProduct(T, owner, pid, { visible: true, featured: false, template: "BURGER", allowHalves: false, promoLabel: "", promoPrice: "" });
    const demo2 = await seedDemoMenu(T, owner);
    expect(demo2.created).toEqual(["Malteada armable", "Postre armable", "Bebida especial"]); expect(demo2.skipped).toEqual([]);
    expect((await menu.publicMenu("mi-carta"))!.items.length).toBe(8);
    // la base protege las tablas nuevas aunque el código falle
    await expect(raw.execute({ sql: `INSERT INTO "MenuSettings" ("id","tenantId","slug","updatedAt") VALUES ('ms-dup','otro-tenant','mi-carta',?)`, args: [now] })).rejects.toThrow(/UNIQUE|FOREIGN/i);
    for (const bad of ["Mi Carta", "ab", "-mal", "mal-", "con espacio"]) await expect(raw.execute({ sql: `UPDATE "MenuSettings" SET "slug" = ? WHERE "tenantId" = ?`, args: [bad, T] }), bad).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "MenuSettings" SET "primaryColor" = 'rojo' WHERE "tenantId" = ?`, args: [T] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "MenuProduct" SET "template" = 'HOLOGRAMA' WHERE "tenantId" = ?`, args: [T] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "MenuOption" SET "includedQty" = 5, "maxQty" = 2 WHERE "tenantId" = ?`, args: [T] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "MenuOption" SET "isRequired" = 1, "includedQty" = 0 WHERE "tenantId" = ? AND "includedQty" = 0`, args: [T] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "MenuGroup" SET "minSelect" = 5, "maxSelect" = 1 WHERE "tenantId" = ?`, args: [T] })).rejects.toThrow(/CHECK/i);
    const two = (await raw.execute({ sql: `SELECT "id" FROM "MenuOption" WHERE "tenantId" = ? LIMIT 2`, args: [T] })).rows.map((r) => String(r.id)).sort();
    await expect(raw.execute({ sql: `INSERT INTO "MenuConflict" ("id","tenantId","optionAId","optionBId") VALUES ('mc-bad',?,?,?)`, args: [T, two[1]!, two[0]!] })).rejects.toThrow(/CHECK/i);       // pares ordenados
    await expect(raw.execute({ sql: `UPDATE "PosOrderItemOption" SET "quantity" = 2`, args: [] })).resolves.toBeDefined();                                                                          // sin filas todavía
  });
  it("V2-8: con 0030 pero SIN la 0033 cada usuario conserva los permisos de su rol y la auditoría sigue registrando; al aplicarla se activa sola", async () => {
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0033_security", "0034_account_move_hardening", "0035_ux_comercial"] });
    const ov = await import("@/lib/rbac/overrides");
    const up = await import("@/lib/rbac/user-permissions");
    const { auditChange } = await import("@/lib/audit");
    expect(await ov.userPermissionsReady()).toBe(false);
    expect(await ov.loadOverrides(T, owner)).toEqual([]); expect((await ov.loadOverridesMany(T, [owner])).size).toBe(0);
    await expect(up.setUserPermissions({ tenantId: T, actor: { id: owner, role: "OWNER" }, userId: "x", desired: {} })).rejects.toThrow(/migración 0033/);
    // la auditoría registra el evento (sin detalle: la tabla aún no existe) y devuelve las diferencias
    const r = await auditChange({ tenantId: T, actorId: owner, action: "v8.test", entity: "Thing", entityId: "t1", before: { a: 1 }, after: { a: 2 } });
    expect(r.id).toBeTruthy(); expect(r.changes).toEqual([{ field: "a", before: "1", after: "2" }]);
    expect(Number((await raw.execute({ sql: `SELECT COUNT(*) AS n FROM "AuditLog" WHERE "action" = 'v8.test'` })).rows[0]!.n)).toBe(1);
    // al aplicar la 0033 todo se activa sin redeploy
    await applyMigrations(migDirs.filter((m) => m === "0033_security"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0034_account_move_hardening", "0035_ux_comercial"] });          // solo falta la 0034 (V2-10)
    expect(await ov.userPermissionsReady()).toBe(true);
    const rid = "u-v8-recep";
    await raw.execute({ sql: `INSERT INTO "User" ("id","tenantId","email","name","passwordHash","role","mustChangePassword","isActive","failedLogins","sessionVersion","createdAt","updatedAt") VALUES (?,?,?,?,?,?,0,1,0,0,?,?)`, args: [rid, T, "v8recep@example.test", "Recepción V8", "x", "RECEPTION", now, now] });
    expect((await up.setUserPermissions({ tenantId: T, actor: { id: owner, role: "OWNER" }, userId: rid, desired: { "cash:use": "DENY" } })).changes).toBe(1);
    expect(await ov.loadOverrides(T, rid)).toEqual([{ permission: "cash:use", effect: "DENY" }]);
    const r2 = await auditChange({ tenantId: T, actorId: owner, action: "v8.test2", entity: "Thing", entityId: "t1", before: { a: 1, passwordHash: "zzz" }, after: { a: 2, passwordHash: "yyy" } });
    const rows = (await raw.execute({ sql: `SELECT "field","beforeValue","afterValue" FROM "AuditDiff" WHERE "auditLogId" = ? ORDER BY "field"`, args: [r2.id!] })).rows;
    expect(rows.map((x) => [x.field, x.beforeValue, x.afterValue])).toEqual([["a", "1", "2"], ["passwordHash", "••••••", "••••••"]]);
    await expect(raw.execute({ sql: `UPDATE "AuditDiff" SET "afterValue" = 'x' WHERE "auditLogId" = ?`, args: [r2.id!] })).rejects.toThrow(/no se edita/);
    await expect(raw.execute({ sql: `INSERT INTO "UserPermission" ("id","tenantId","userId","permission","effect","createdById","updatedAt") VALUES ('up-bad',?,?,'cash:use','TAL',?,?)`, args: [T, rid, owner, now] })).rejects.toThrow(/CHECK/i);
  });
  it("V2-10: con 0033 pero SIN la 0034 todo funciona con el disparador de la 0028; al aplicar la 0034 solo cambia ese disparador y la base queda al día", async () => {
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0034_account_move_hardening", "0035_ux_comercial"], applied: 33, expected: 35 });
    const trig = async () => String((await raw.execute(`SELECT sql FROM sqlite_master WHERE name = 'AccountLine_move_logged'`)).rows[0]!.sql);
    const before = await trig();
    expect(before).toContain(`(SELECT "status" FROM "Account"`);                           // texto de la 0028
    const tables = (await raw.execute(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'`)).rows[0]!.n;
    await applyMigrations(migDirs.filter((m) => m === "0034_account_move_hardening"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: false, pending: ["0035_ux_comercial"], applied: 34, expected: 35 });
    const after = await trig();
    expect(after).not.toBe(before); expect(after).toContain(`NOT EXISTS (SELECT 1 FROM "Account" a`);
    expect((await raw.execute(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'`)).rows[0]!.n).toEqual(tables);   // ninguna tabla nueva ni borrada
  });
  it("V2-12: SIN la 0035 el plano y la marca funcionan como siempre; al aplicarla solo aparecen tres tablas nuevas y todo se puede guardar", async () => {
    const { __resetSchemaCache, schemaStatus } = await import("@/lib/db/schema");
    __resetSchemaCache();
    const floor = await import("@/lib/pos/floor"), brand = await import("@/lib/branding/service");
    const f0 = await floor.getFloor(T);
    expect(f0).toMatchObject({ ready: false, widthCm: 1200, depthCm: 800, gridCm: 50 });
    const m1 = (await floor.floorTables(T, f0)).find((t) => t.name === "M1")!;
    expect(m1.saved).toBe(false);
    // arrastrar sin la 0035: guarda la posición en % como siempre (medidas y rotación no se persisten todavía)
    await floor.saveTableGeometry(T, owner, m1.id, { xCm: 600, yCm: 400, widthCm: 80, depthCm: 80, rotation: 0 });
    expect((await raw.execute({ sql: `SELECT "posX","posY" FROM "DiningTable" WHERE "id" = ?`, args: [m1.id] })).rows[0]).toMatchObject({ posX: 50, posY: 50 });
    await expect(floor.saveFloor(T, owner, { widthCm: 1000, depthCm: 800, gridCm: 50 })).rejects.toThrow(/0035/);
    expect(await brand.getBranding(T)).toBeNull();
    await expect(brand.saveBrandColors(T, owner, "#123456", "")).rejects.toThrow(/0035/);
    const defs = async () => (await raw.execute(`SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)).rows.map((r) => `${r.name}|${r.sql}`);
    const before = await defs();
    await applyMigrations(migDirs.filter((m) => m === "0035_ux_comercial"));
    __resetSchemaCache();
    expect(await schemaStatus()).toMatchObject({ ok: true, pending: [], applied: 35, expected: 35 });
    const after = await defs();
    expect(after.length).toBe(before.length + 3);
    expect(before.every((d) => after.includes(d))).toBe(true);                                       // ninguna tabla existente cambia de definición
    // plano: medidas del salón, cuadrícula, posición precisa, tamaño y rotación
    await floor.saveFloor(T, owner, { widthCm: 1000, depthCm: 800, gridCm: 25 });
    expect(await floor.getFloor(T)).toMatchObject({ ready: true, widthCm: 1000, gridCm: 25 });
    await floor.saveTableGeometry(T, owner, m1.id, { xCm: 312, yCm: 210, widthCm: 160, depthCm: 80, rotation: 90 });
    const saved = (await floor.floorTables(T, await floor.getFloor(T))).find((t) => t.id === m1.id)!;
    expect(saved).toMatchObject({ saved: true, layout: { xCm: 312, yCm: 210, widthCm: 160, depthCm: 80, rotation: 90 } });
    expect((await raw.execute({ sql: `SELECT "posX" FROM "DiningTable" WHERE "id" = ?`, args: [m1.id] })).rows[0]).toMatchObject({ posX: 31 });   // % sincronizado
    await expect(floor.saveFloor(T, owner, { widthCm: 250, depthCm: 250, gridCm: 25 })).rejects.toThrow(/quedarían fuera del salón: M1/);
    await expect(raw.execute({ sql: `INSERT INTO "DiningTableLayout" ("id","tenantId","tableId","xCm","yCm","widthCm","depthCm","rotation","updatedAt") VALUES ('l-bad',?,'no-existe',1,1,80,80,0,?)`, args: [T, now] })).rejects.toThrow(/FOREIGN KEY/i);
    // marca: colores, logo ligero validado por bytes, dirección https
    await brand.saveBrandColors(T, owner, "#123456", "#F59E0B");
    expect(await brand.getBranding(T)).toMatchObject({ primaryColor: "#123456", accentColor: "#f59e0b", logo: null });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(1)]);
    await brand.saveLogoBytes(T, owner, png);
    expect(await brand.getLogoBytes(T)).toMatchObject({ mime: "image/png" });
    await expect(brand.saveLogoBytes(T, owner, new Uint8Array(200 * 1024).fill(1))).rejects.toThrow(/150 KB/);
    await expect(brand.saveLogoBytes(T, owner, new Uint8Array(64).fill(7))).rejects.toThrow(/PNG, WebP o JPEG/);
    await expect(brand.saveLogoUrl(T, owner, "http://inseguro.pe/logo.png")).rejects.toThrow(/https/);
    await expect(brand.saveLogoUrl(T, owner, "https://localhost/logo.png")).rejects.toThrow(/pública/);
    await brand.saveLogoUrl(T, owner, "https://mi-local.pe/logo.png");
    expect(await brand.getBranding(T)).toMatchObject({ logo: "url", logoUrl: "https://mi-local.pe/logo.png" });
    expect(await brand.getLogoBytes(T)).toBeNull();                                                  // la dirección reemplaza al archivo
    await expect(raw.execute({ sql: `UPDATE "TenantBranding" SET "primaryColor" = 'red' WHERE "tenantId" = ?`, args: [T] })).rejects.toThrow(/CHECK/i);
    await expect(raw.execute({ sql: `UPDATE "TenantBranding" SET "logoUrl" = 'javascript:alert(1)' WHERE "tenantId" = ?`, args: [T] })).rejects.toThrow(/CHECK/i);
  });
});
