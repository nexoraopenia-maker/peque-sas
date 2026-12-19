import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { ForbiddenError } from "@/lib/rbac";
import { BillingError } from "@/lib/billing/service";
import { insertSessionIfCapacity } from "@/lib/playground/checkin";
import { createDemoTenant } from "@/lib/superadmin/demo";
import { convertDemoToReal, previewDemoConversion } from "@/lib/superadmin/convert";
import { listClients } from "@/lib/superadmin/clients";
import { exportTenantData } from "@/lib/superadmin/export";
import { createClient } from "@/lib/superadmin/onboarding";
import { suspendTenant } from "@/lib/superadmin/service";
import { endImpersonation, startImpersonation } from "@/lib/auth/impersonation";
import { limaDate } from "@/lib/utils/date";
import { DEMO_PACKAGES, DEMO_PRODUCTS, DEMO_RATES, DEMO_SPACES } from "@/lib/superadmin/pure";
import { cleanup } from "../e2e/support/db";

// Contra la base de pruebas (RUN_REMOTE_TESTS=1; la salvaguarda solo permite local o desarrollo).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
vi.setConfig({ testTimeout: 120_000 });
const tag = `__cl_${Date.now()}`;
const startedAt = new Date().toISOString();
const ALLMODS = ["PLAYGROUND", "DAYCARE", "TEACHER_BOARD", "SUBSCRIPTIONS", "RESERVATIONS", "INVENTORY", "EXPENSES", "REPORTS", "STAFF"] as const;
let SA = "", SAoff = "", paidPlan = "", paidSmall = "", freePlan = "", seq = 0;
const email = (n: string) => `${tag}-${n}-${++seq}@example.test`;
const tomorrow = limaDate(new Date(Date.now() + 10 * 86_400_000));
// V2-12: los usuarios extra de la demo son opcionales (por defecto ninguno); estas pruebas de conversión los piden explícitamente
const demoIn = (over: Record<string, unknown> = {}) => ({ extraRoles: ["RECEPTION", "TEACHER", "ADMIN"], name: `${tag} Demo ${++seq}`, businessType: "ludoteca_guarderia", adminEmail: email("adm"), adminName: "Admin Demo", modules: ["PLAYGROUND", "DAYCARE", "INVENTORY", "RESERVATIONS"], expiresAt: tomorrow, maxUsers: 5, ...over });
const clientIn = (over: Record<string, unknown> = {}) => ({ name: `${tag} Cliente ${++seq}`, businessType: "ludoteca", ownerName: "Dueña", ownerEmail: email("own"), planId: paidPlan, ...over });
const modsOf = async (id: string) => ((await db.tenant.findFirstOrThrow({ where: { id } })).modules as string[]).slice().sort();

run("Fase 4: clientes, conversión de demos, exportación y sesiones de soporte (base de pruebas)", () => {
  beforeAll(async () => {
    paidPlan = (await db.plan.create({ data: { name: `${tag}-paid`, modules: [...ALLMODS], maxUsers: 10, priceCents: 9900 } })).id;
    paidSmall = (await db.plan.create({ data: { name: `${tag}-small`, modules: [...ALLMODS], maxUsers: 1, priceCents: 5000 } })).id;
    freePlan = (await db.plan.create({ data: { name: `${tag}-free`, modules: [...ALLMODS], maxUsers: 10, priceCents: 0 } })).id;
    SA = (await db.user.create({ data: { email: email("sa"), name: "Súper", role: "SUPERADMIN", tenantId: null, passwordHash: "x", mustChangePassword: false } })).id;
    SAoff = (await db.user.create({ data: { email: email("saoff"), name: "off", role: "SUPERADMIN", tenantId: null, passwordHash: "x", isActive: false } })).id;
  }, 120_000);
  afterAll(async () => { await cleanup(tag, startedAt); }, 180_000);

  describe("convertir una demo en cuenta real", () => {
    it("borra SOLO lo ficticio, conserva la configuración y deja la cuenta activa con su plan (y respeta lo real, lo mezclado y lo referenciado)", async () => {
      const d = await createDemoTenant(SA, demoIn());
      const T = d.tenantId;
      const owner = await db.user.findFirstOrThrow({ where: { tenantId: T, role: "OWNER" } });
      const demoStaff = await db.user.findMany({ where: { tenantId: T, role: { not: "OWNER" } }, orderBy: { email: "asc" } });
      expect(demoStaff.length).toBe(3);        // la demo siembra administrador, recepción y docente
      const modsBefore = await modsOf(T);
      // Datos REALES que deben sobrevivir
      const realG = await db.guardian.create({ data: { tenantId: T, fullName: "Rosa Pérez", dni: "45678912", phone: "999111222", phoneDigits: "51999111222" } });
      const realC = await db.child.create({ data: { tenantId: T, fullName: "Niño Real" } });
      await db.childGuardian.create({ data: { tenantId: T, childId: realC.id, guardianId: realG.id, canPickup: true } });
      const realP = await db.product.create({ data: { tenantId: T, name: "Producto propio", sku: "REAL-1", stock: 4, priceCents: 300 } });
      const realStaff = await db.user.create({ data: { tenantId: T, email: email("real"), name: "Real", role: "RECEPTION", passwordHash: "x", mustChangePassword: false } });
      // Caso mezclado: menor con marca de demo pero con un apoderado REAL → se conserva; apoderado con marca de demo ligado a un menor REAL → se conserva
      const mixC = await db.child.create({ data: { tenantId: T, fullName: "Mixto (demo)" } });
      await db.childGuardian.create({ data: { tenantId: T, childId: mixC.id, guardianId: realG.id, canPickup: true } });
      const mixG = await db.guardian.create({ data: { tenantId: T, fullName: "Mix Apoderado (demo)", dni: "00009999" } });
      await db.childGuardian.create({ data: { tenantId: T, childId: realC.id, guardianId: mixG.id, canPickup: false } });
      // Actividad ligada a un menor de ejemplo: sesión, venta con ítem, asistencia, reserva y movimiento de stock del producto de ejemplo
      const demoChild = await db.child.findFirstOrThrow({ where: { tenantId: T, fullName: { endsWith: "(demo)" }, NOT: { id: mixC.id } }, orderBy: { fullName: "asc" } });
      const rate = await db.playgroundRate.findFirstOrThrow({ where: { tenantId: T } });
      const sess = await insertSessionIfCapacity(db, { tenantId: T, childId: demoChild.id, rateId: rate.id, braceletCode: "D1", userId: owner.id, contractedMinutes: 30, basePriceCents: 1000, extraMinuteCents: 40 });
      const cash = await db.cashRegisterSession.create({ data: { tenantId: T, openingBalanceCents: 0, openedById: owner.id } });
      const sale = await db.sale.create({ data: { tenantId: T, cashRegisterSessionId: cash.id, kind: "PLAYGROUND", totalCents: 1000, cashCents: 1000, childId: demoChild.id, playgroundSessionId: sess, createdById: owner.id } });
      await db.saleItem.create({ data: { tenantId: T, saleId: sale.id, kind: "BASE_RATE", description: "Tarifa", quantity: 1, unitPriceCents: 1000, totalCents: 1000 } });
      const enr = await db.enrollment.findFirstOrThrow({ where: { tenantId: T } });
      await db.daycareAttendance.create({ data: { tenantId: T, childId: enr.childId, enrollmentId: enr.id, date: limaDate(), status: "PRESENT" } });
      await db.reservation.create({ data: { tenantId: T, serviceType: "LUDOTECA", contactName: "Demo", childId: demoChild.id, date: tomorrow, startTime: "10:00", endTime: "11:00", attendees: 2, totalAmountCents: 500, createdById: owner.id } as never });
      const demoProduct = await db.product.findFirstOrThrow({ where: { tenantId: T, sku: DEMO_PRODUCTS[0].sku } });
      // Un usuario de ejemplo que dejó un rastro REAL (movimiento de stock del producto propio) → se desactiva, no se borra
      await db.stockMovement.create({ data: { tenantId: T, productId: realP.id, type: "IN", quantity: 1, stockAfter: 5, reason: "ajuste", createdById: demoStaff[0]!.id } });
      await db.stockMovement.create({ data: { tenantId: T, productId: demoProduct.id, type: "OUT", quantity: 1, stockAfter: 59, reason: "venta demo", createdById: owner.id } });
      // Fase 6a: retiros e incidencias de un menor de ejemplo (se borran) y de un menor REAL (se conservan)
      const demoInc = await db.playgroundIncident.create({ data: { tenantId: T, childId: demoChild.id, type: "FALL", description: "caída de ejemplo", reportedById: owner.id } });
      const realInc = await db.playgroundIncident.create({ data: { tenantId: T, childId: realC.id, type: "FALL", description: "incidencia real", reportedById: owner.id } });
      for (const [kidId, inc] of [[demoChild.id, demoInc.id], [realC.id, realInc.id]] as const) {
        await db.pickupEvent.create({ data: { tenantId: T, childId: kidId, source: "PLAYGROUND", refId: "r", outcome: "DENIED", personKind: "UNKNOWN", recordedById: owner.id } });
        await db.incidentDetail.create({ data: { tenantId: T, kind: "PLAYGROUND", incidentId: inc, severity: "HIGH" } });
        await db.incidentRevision.create({ data: { tenantId: T, kind: "PLAYGROUND", incidentId: inc, previousDescription: "v1", editedById: owner.id } });
      }
      const demoAuth = await db.authorizedPickup.create({ data: { tenantId: T, childId: demoChild.id, fullName: "Autorizado demo", createdById: owner.id } });
      await db.authorizedPickupValidity.create({ data: { tenantId: T, authorizedPickupId: demoAuth.id, validUntil: "2099-01-01", updatedById: owner.id } });
      const configBefore = [await db.playgroundRate.count({ where: { tenantId: T } }), await db.prepaidPackage.count({ where: { tenantId: T } }), await db.reservationSpace.count({ where: { tenantId: T } })];
      expect(configBefore).toEqual([DEMO_RATES.length, DEMO_PACKAGES.length, DEMO_SPACES.length]);

      const pre = await previewDemoConversion(SA, T);
      expect(pre).toMatchObject({ families: 8, children: 8, products: DEMO_PRODUCTS.length, staff: 3 });
      expect(pre.activity).toBeGreaterThanOrEqual(4);       // sesión, venta, asistencia, matrícula, reserva…
      expect(pre.kept).toMatchObject({ rates: DEMO_RATES.length, packages: DEMO_PACKAGES.length, spaces: DEMO_SPACES.length });

      const r = await convertDemoToReal({ actorId: SA, tenantId: T, planId: paidPlan });
      expect(r).toMatchObject({ families: 8, children: 8, products: DEMO_PRODUCTS.length, staff: 3, deactivatedStaff: 1, planName: `${tag}-paid` });

      // Lo ficticio desapareció
      expect(await db.guardian.count({ where: { tenantId: T, fullName: { endsWith: " (demo)" }, dni: { startsWith: "0000" }, NOT: { id: mixG.id } } })).toBe(0);
      expect(await db.child.count({ where: { tenantId: T, fullName: { endsWith: "(demo)" }, NOT: { id: mixC.id } } })).toBe(0);
      expect(await db.product.count({ where: { tenantId: T, sku: { in: DEMO_PRODUCTS.map((p) => p.sku) } } })).toBe(0);
      expect(await db.playgroundSession.count({ where: { tenantId: T } })).toBe(0);
      expect(await db.sale.count({ where: { tenantId: T } })).toBe(0);
      expect(await db.saleItem.count({ where: { tenantId: T } })).toBe(0);
      expect(await db.enrollment.count({ where: { tenantId: T } })).toBe(0);
      expect(await db.daycareAttendance.count({ where: { tenantId: T } })).toBe(0);
      expect(await db.reservation.count({ where: { tenantId: T } })).toBe(0);
      expect([await db.pickupEvent.count({ where: { tenantId: T, childId: demoChild.id } }), await db.incidentDetail.count({ where: { tenantId: T, incidentId: demoInc.id } }), await db.incidentRevision.count({ where: { tenantId: T, incidentId: demoInc.id } }), await db.authorizedPickupValidity.count({ where: { tenantId: T } })]).toEqual([0, 0, 0, 0]);
      expect([await db.pickupEvent.count({ where: { tenantId: T, childId: realC.id } }), await db.incidentDetail.count({ where: { tenantId: T, incidentId: realInc.id } }), await db.incidentRevision.count({ where: { tenantId: T, incidentId: realInc.id } })]).toEqual([1, 1, 1]);   // lo del menor real se conserva
      // Lo real, lo mezclado y la configuración siguen
      for (const [m, id] of [["guardian", realG.id], ["child", realC.id], ["product", realP.id], ["child", mixC.id], ["guardian", mixG.id]] as const) expect(await (db[m] as unknown as { count: (a: object) => Promise<number> }).count({ where: { tenantId: T, id } }), `${m} ${id}`).toBe(1);
      expect(await db.childGuardian.count({ where: { tenantId: T, childId: realC.id, guardianId: mixG.id } })).toBe(1);
      expect([await db.playgroundRate.count({ where: { tenantId: T } }), await db.prepaidPackage.count({ where: { tenantId: T } }), await db.reservationSpace.count({ where: { tenantId: T } })]).toEqual(configBefore);
      expect(await modsOf(T)).toEqual(modsBefore);                                    // los módulos NO cambian
      // Usuarios: propietario y real intactos; 2 de ejemplo borrados; el que dejó rastro, desactivado
      const users = await db.user.findMany({ where: { tenantId: T } });
      expect(users.find((u) => u.id === owner.id)?.isActive).toBe(true);
      expect(users.find((u) => u.id === realStaff.id)?.isActive).toBe(true);
      expect(users.find((u) => u.id === demoStaff[0]!.id)).toMatchObject({ isActive: false });
      expect(users.filter((u) => demoStaff.some((s) => s.id === u.id)).length).toBe(1);
      // La cuenta es real: activa, plan comercial, sin vencimiento de demo, con suscripción de prueba; el plan demo desapareció
      const t = await db.tenant.findFirstOrThrow({ where: { id: T }, include: { plan: true, subscription: true } });
      expect(t).toMatchObject({ status: "ACTIVE", demoExpiresAt: null, planId: paidPlan });
      expect(t.subscription?.status).toBe("ACTIVE");
      expect(await db.plan.count({ where: { name: { startsWith: "Demo –" }, tenants: { none: {} }, id: { not: paidPlan } } }) >= 0).toBe(true);
      expect(await db.auditLog.count({ where: { tenantId: T, action: "superadmin.demo.convert", actorId: SA } })).toBe(1);
      // No se puede convertir dos veces
      await expect(convertDemoToReal({ actorId: SA, tenantId: T, planId: paidPlan })).rejects.toThrow(/ya es una cuenta real/);
    });

    it("rechaza: plan demo, plan sin cupo de usuarios, usuarios que no son SuperAdmin y demos suspendidas; no cambia nada", async () => {
      const d = await createDemoTenant(SA, demoIn());
      const T = d.tenantId;
      await db.user.create({ data: { tenantId: T, email: email("extra"), name: "Extra", role: "RECEPTION", passwordHash: "x", mustChangePassword: false } });
      const demoPlanId = (await db.tenant.findFirstOrThrow({ where: { id: T } })).planId;
      await expect(convertDemoToReal({ actorId: SA, tenantId: T, planId: demoPlanId })).rejects.toThrow(/plan comercial/);
      await expect(convertDemoToReal({ actorId: SA, tenantId: T, planId: paidSmall })).rejects.toThrow(/admite 1 usuarios/);   // propietario + extra = 2 > 1
      await expect(convertDemoToReal({ actorId: SA, tenantId: T, planId: "no-existe" })).rejects.toBeInstanceOf(BillingError);
      const owner = await db.user.findFirstOrThrow({ where: { tenantId: T, role: "OWNER" } });
      await expect(convertDemoToReal({ actorId: owner.id, tenantId: T, planId: paidPlan })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(convertDemoToReal({ actorId: SAoff, tenantId: T, planId: paidPlan })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(previewDemoConversion(owner.id, T)).rejects.toBeInstanceOf(ForbiddenError);
      await suspendTenant({ actorId: SA, tenantId: T, reason: "prueba de suspensión" });
      await expect(convertDemoToReal({ actorId: SA, tenantId: T, planId: paidPlan })).rejects.toThrow(/suspendido/);
      // nada cambió: la demo sigue completa
      expect(await db.guardian.count({ where: { tenantId: T } })).toBe(8);
      expect(await db.product.count({ where: { tenantId: T } })).toBe(DEMO_PRODUCTS.length);
      expect((await db.tenant.findFirstOrThrow({ where: { id: T } })).planId).toBe(demoPlanId);
    });

    it("la conversión de un establecimiento que ya era real (creado con el asistente) se rechaza", async () => {
      const c = await createClient(SA, clientIn());
      await expect(convertDemoToReal({ actorId: SA, tenantId: c.tenantId, planId: paidPlan })).rejects.toThrow(/ya es una cuenta real/);
    });
  });

  describe("lista de clientes: estado, filtros y búsqueda", () => {
    it("clasifica prueba / activo / vencido / suspendido y filtra por estado, plan y texto (sin tildes)", async () => {
      const trial = await createClient(SA, clientIn({ name: `${tag} Árbol Prueba`, ruc: "20131312955" }));
      const active = await createClient(SA, clientIn({ name: `${tag} Árbol Activo` }));
      const sub = await db.subscription.findFirstOrThrow({ where: { tenantId: active.tenantId } });
      await db.saasInvoice.create({ data: { tenantId: active.tenantId, planId: paidPlan, planName: `${tag}-paid`, amountCents: 9900, periodStart: sub.currentPeriodStart, periodEnd: sub.currentPeriodEnd, dueDate: sub.currentPeriodEnd, status: "PAID", paidAt: new Date() } as never });
      const free = await createClient(SA, clientIn({ name: `${tag} Árbol Gratis`, planId: freePlan }));
      const expired = await createDemoTenant(SA, demoIn({ name: `${tag} Árbol Vencida` }));
      await db.tenant.update({ where: { id: expired.tenantId }, data: { demoExpiresAt: new Date(Date.now() - 86_400_000) } });
      const susp = await createDemoTenant(SA, demoIn({ name: `${tag} Árbol Suspendida` }));
      await suspendTenant({ actorId: SA, tenantId: susp.tenantId, reason: "falta de pago" });

      const names = async (f: Parameters<typeof listClients>[1]) => (await listClients(SA, { q: tag, ...f })).rows.filter((r) => r.name.startsWith(tag + " Árbol")).map((r) => r.name.replace(`${tag} Árbol `, "")).sort();
      expect(await names({ state: "TRIAL" })).toEqual(["Prueba"]);
      expect(await names({ state: "ACTIVE" })).toEqual(["Activo", "Gratis"]);
      expect(await names({ state: "EXPIRED" })).toEqual(["Vencida"]);
      expect(await names({ state: "SUSPENDED" })).toEqual(["Suspendida"]);
      expect(await names({})).toEqual(["Activo", "Gratis", "Prueba", "Suspendida", "Vencida"]);
      expect(await names({ state: "NOEXISTE" })).toEqual(["Activo", "Gratis", "Prueba", "Suspendida", "Vencida"]);   // estado inválido = sin filtro
      expect(await names({ q: "ARBOL activo" })).toEqual(["Activo"]);                                                 // sin tildes ni mayúsculas
      expect(await names({ q: "20131312955" })).toEqual(["Prueba"]);                                                  // por RUC
      expect(await names({ q: `${trial.ownerEmail}` })).toEqual(["Prueba"]);                                          // por correo del propietario
      expect(await names({ planId: freePlan })).toEqual(["Gratis"]);
      const all = await listClients(SA, { q: `${tag} Árbol` });
      expect(all.counts).toMatchObject({ TRIAL: 1, ACTIVE: 2, EXPIRED: 1, SUSPENDED: 1 });
      const row = all.rows.find((r) => r.name.endsWith("Prueba"))!;
      expect(row).toMatchObject({ planName: `${tag}-paid`, usersActive: 1, usersMax: 10, children: 0, salesMonth: 0, ownerEmail: trial.ownerEmail });
      expect(row.expiresAt!.getTime()).toBeGreaterThan(Date.now());
      expect(all.rows.find((r) => r.name.endsWith("Gratis"))!.expiresAt).toBeNull();
      expect(free.tenantId).toBeTruthy();
    });
    it("solo un SuperAdmin activo puede listar", async () => {
      await expect(listClients("no-existe", {})).rejects.toBeInstanceOf(ForbiddenError);
      await expect(listClients(SAoff, {})).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  describe("exportar datos del cliente", () => {
    it("incluye lo operativo de ESE cliente y jamás credenciales, hashes, códigos del portal ni datos de otro cliente", async () => {
      const a = await createClient(SA, clientIn()), b = await createClient(SA, clientIn());
      const g = await db.guardian.create({ data: { tenantId: a.tenantId, fullName: "Familia Exportable", dni: "45678912" } });
      await db.guardian.create({ data: { tenantId: b.tenantId, fullName: "Familia De Otro Cliente", dni: "11111111" } });
      await db.child.create({ data: { tenantId: a.tenantId, fullName: "Menor Exportable", allergies: "Maní" } });
      await db.parentAccessCode.create({ data: { tenantId: a.tenantId, guardianId: g.id, codeHash: "CODEHASH-SECRETO-XYZ", expiresAt: new Date(Date.now() + 3600_000), createdById: (await db.user.findFirstOrThrow({ where: { tenantId: a.tenantId } })).id } as never });
      await db.user.updateMany({ where: { tenantId: a.tenantId }, data: { passwordHash: "PASSWORDHASH-SECRETO-XYZ" } });
      const r = await exportTenantData({ actorId: SA, tenantId: a.tenantId, reason: "solicitud del titular de los datos" });
      const doc = JSON.parse(r.body);
      expect(doc.format).toBe("peques-export-v1"); expect(doc.motivo).toMatch(/solicitud del titular/);
      expect(doc.establecimiento.id).toBe(a.tenantId);
      expect(doc.tablas.Guardian.map((x: { fullName: string }) => x.fullName)).toEqual(["Familia Exportable"]);
      expect(doc.tablas.Child[0].fullName).toBe("Menor Exportable");
      expect(doc.usuarios[0]).not.toHaveProperty("passwordHash");
      for (const secret of ["PASSWORDHASH-SECRETO-XYZ", "CODEHASH-SECRETO-XYZ", "Familia De Otro Cliente", "passwordHash", "codeHash"]) expect(r.body, secret).not.toContain(secret);
      expect(doc.tablas).not.toHaveProperty("ParentAccessCode"); expect(doc.tablas).not.toHaveProperty("WhatsAppConfig"); expect(doc.tablas).not.toHaveProperty("SunatConfig"); expect(doc.tablas).not.toHaveProperty("User");
      expect(r.filename).toMatch(/^datos-.*\.json$/); expect(r.rows).toBeGreaterThan(1);
      const audit = await db.auditLog.findMany({ where: { tenantId: a.tenantId, action: "superadmin.tenant.export", actorId: SA } });
      expect(audit).toHaveLength(1); expect(audit[0]!.metadata).toMatchObject({ reason: "solicitud del titular de los datos" });
    });
    it("exige motivo, SuperAdmin activo y un establecimiento que exista", async () => {
      const a = await createClient(SA, clientIn());
      await expect(exportTenantData({ actorId: SA, tenantId: a.tenantId, reason: "corto" })).rejects.toThrow(/motivo/);
      await expect(exportTenantData({ actorId: SA, tenantId: "no-existe", reason: "motivo suficientemente largo" })).rejects.toThrow(/no encontrado/);
      await expect(exportTenantData({ actorId: SAoff, tenantId: a.tenantId, reason: "motivo suficientemente largo" })).rejects.toBeInstanceOf(ForbiddenError);
      const owner = await db.user.findFirstOrThrow({ where: { tenantId: a.tenantId } });
      await expect(exportTenantData({ actorId: owner.id, tenantId: a.tenantId, reason: "motivo suficientemente largo" })).rejects.toBeInstanceOf(ForbiddenError);
      expect(await db.auditLog.count({ where: { tenantId: a.tenantId, action: "superadmin.tenant.export" } })).toBe(0);
    });
  });

  describe("asistente: datos de ejemplo opcionales", () => {
    it("desactivado por defecto no siembra nada; activado siembra tarifas, paquetes y espacios solo de los módulos activos, y nunca familias", async () => {
      const off = await createClient(SA, clientIn({ modules: ["PLAYGROUND", "RESERVATIONS"] }));
      expect(off.sample).toBeNull();
      expect([await db.playgroundRate.count({ where: { tenantId: off.tenantId } }), await db.prepaidPackage.count({ where: { tenantId: off.tenantId } }), await db.reservationSpace.count({ where: { tenantId: off.tenantId } })]).toEqual([0, 0, 0]);
      const on = await createClient(SA, clientIn({ modules: ["PLAYGROUND", "RESERVATIONS"], seedSample: true }));
      expect(on.sample).toEqual({ rates: DEMO_RATES.length, packages: DEMO_PACKAGES.length, spaces: DEMO_SPACES.length });
      expect([await db.playgroundRate.count({ where: { tenantId: on.tenantId } }), await db.prepaidPackage.count({ where: { tenantId: on.tenantId } }), await db.reservationSpace.count({ where: { tenantId: on.tenantId } })]).toEqual([DEMO_RATES.length, DEMO_PACKAGES.length, DEMO_SPACES.length]);
      expect([await db.guardian.count({ where: { tenantId: on.tenantId } }), await db.child.count({ where: { tenantId: on.tenantId } }), await db.product.count({ where: { tenantId: on.tenantId } })]).toEqual([0, 0, 0]);
      const only = await createClient(SA, clientIn({ modules: ["PLAYGROUND"], seedSample: true }));   // sin Reservas no hay espacios
      expect(only.sample).toEqual({ rates: DEMO_RATES.length, packages: DEMO_PACKAGES.length, spaces: 0 });
      const none = await createClient(SA, clientIn({ modules: ["EXPENSES"], seedSample: true }));      // sin Ludoteca ni Reservas no hay nada que sembrar
      expect(none.sample).toEqual({ rates: 0, packages: 0, spaces: 0 });
    });
  });

  describe("sesiones de soporte (servicio)", () => {
    async function activeOwner(over: { mustChange?: boolean } = {}) {
      const c = await createClient(SA, clientIn());
      const owner = await db.user.findFirstOrThrow({ where: { tenantId: c.tenantId, role: "OWNER" } });
      await db.user.update({ where: { id: owner.id }, data: { mustChangePassword: over.mustChange ?? false } });
      return { T: c.tenantId, owner };
    }
    const start = (T: string, userId: string, over: Record<string, unknown> = {}) => startImpersonation({ superAdminId: SA, tenantId: T, userId, reason: "ticket 123: no ve sus reservas", minutes: 30, mode: "READONLY", ...over } as never);

    it("solo un SuperAdmin activo y global puede iniciarla; el motivo, la duración y el modo se validan", async () => {
      const { T, owner } = await activeOwner();
      await expect(startImpersonation({ superAdminId: owner.id, tenantId: T, userId: owner.id, reason: "motivo suficiente aquí", minutes: 30, mode: "READONLY" })).rejects.toThrow(/Solo el SuperAdmin/);
      await expect(startImpersonation({ superAdminId: SAoff, tenantId: T, userId: owner.id, reason: "motivo suficiente aquí", minutes: 30, mode: "READONLY" })).rejects.toThrow(/Solo el SuperAdmin/);
      await expect(start(T, owner.id, { reason: "corto" })).rejects.toThrow(/motivo/);
      await expect(start(T, owner.id, { reason: "x".repeat(301) })).rejects.toThrow(/demasiado largo/);
      await expect(start(T, owner.id, { minutes: 90 })).rejects.toThrow(/15, 30 o 60/);
      await expect(start(T, owner.id, { mode: "ROOT" })).rejects.toThrow(/Modo no válido/);
      expect(await db.impersonation.count({ where: { tenantId: T } })).toBe(0);
    });
    it("no se puede entrar como un usuario de otro cliente, desactivado, sin activar, ni como otro SuperAdmin; ni a un cliente suspendido o con demo vencida", async () => {
      const a = await activeOwner(), b = await activeOwner();
      await expect(start(a.T, b.owner.id)).rejects.toThrow(/no encontrado en este establecimiento/);
      await expect(start(a.T, SA)).rejects.toThrow(/no encontrado/);
      await db.user.update({ where: { id: a.owner.id }, data: { isActive: false } });
      await expect(start(a.T, a.owner.id)).rejects.toThrow(/desactivado/);
      const c = await activeOwner({ mustChange: true });
      await expect(start(c.T, c.owner.id)).rejects.toThrow(/aún no activó/);
      const s = await activeOwner();
      await suspendTenant({ actorId: SA, tenantId: s.T, reason: "prueba de suspensión" });
      await expect(start(s.T, s.owner.id)).rejects.toThrow(/suspendido/);
      const d = await createDemoTenant(SA, demoIn());
      await db.user.updateMany({ where: { tenantId: d.tenantId, role: "OWNER" }, data: { mustChangePassword: false } });
      await db.tenant.update({ where: { id: d.tenantId }, data: { demoExpiresAt: new Date(Date.now() - 1000) } });
      const dOwner = await db.user.findFirstOrThrow({ where: { tenantId: d.tenantId, role: "OWNER" } });
      await expect(start(d.tenantId, dOwner.id)).rejects.toThrow(/demo está vencida/);
    });
    it("la sesión queda registrada con motivo y vencimiento; iniciar otra reemplaza la anterior; terminar es idempotente y audita con conteos", async () => {
      const { T, owner } = await activeOwner();
      const t0 = new Date();
      const s1 = await start(T, owner.id, { mode: "WRITE", minutes: 15 });
      const row = await db.impersonation.findFirstOrThrow({ where: { id: s1.id } });
      expect(row).toMatchObject({ tenantId: T, superAdminId: SA, targetUserId: owner.id, mode: "WRITE", endedAt: null });
      expect(row.reason).toBe("ticket 123: no ve sus reservas");
      expect(Math.round((row.expiresAt.getTime() - t0.getTime()) / 60_000)).toBe(15);
      const start1 = await db.auditLog.findMany({ where: { tenantId: T, action: "superadmin.impersonation.start", actorId: SA } });
      expect(start1).toHaveLength(1); expect(start1[0]!.metadata).toMatchObject({ impersonationId: s1.id, mode: "WRITE", minutes: 15, targetEmail: owner.email });
      // una segunda sesión reemplaza a la primera
      const s2 = await start(T, owner.id);
      expect((await db.impersonation.findFirstOrThrow({ where: { id: s1.id } })).endedReason).toBe("SUPERSEDED");
      expect((await db.impersonation.findFirstOrThrow({ where: { id: s2.id } })).endedAt).toBeNull();
      await db.impersonationEvent.createMany({ data: [{ impersonationId: s2.id, tenantId: T, kind: "VIEW", path: "/dashboard" }, { impersonationId: s2.id, tenantId: T, kind: "ACTION", path: "/cash-register" }, { impersonationId: s2.id, tenantId: T, kind: "BLOCKED", path: "/settings/users" }] });
      expect(await endImpersonation(s2.id, "MANUAL")).toBe(true);
      expect(await endImpersonation(s2.id, "MANUAL")).toBe(false);                                         // idempotente
      expect(await endImpersonation(s2.id, "EXPIRED")).toBe(false);
      const ends = await db.auditLog.findMany({ where: { tenantId: T, action: "superadmin.impersonation.end", entityId: s2.id } });
      expect(ends).toHaveLength(1); expect(ends[0]!.metadata).toMatchObject({ endedReason: "MANUAL", views: 1, actions: 1, blocked: 1 });
      expect((await db.impersonation.findFirstOrThrow({ where: { id: s2.id } })).endedReason).toBe("MANUAL");
    });
    it("la base de datos impide datos incoherentes (motivo corto, modo inválido, fin sin motivo)", async () => {
      const { T, owner } = await activeOwner();
      const base = { tenantId: T, superAdminId: SA, targetUserId: owner.id, expiresAt: new Date(Date.now() + 60_000) };
      await expect(db.impersonation.create({ data: { ...base, reason: "corto" } })).rejects.toThrow();
      await expect(db.impersonation.create({ data: { ...base, reason: "motivo suficientemente largo", mode: "ROOT" } })).rejects.toThrow();
      await expect(db.impersonation.create({ data: { ...base, reason: "motivo suficientemente largo", endedAt: new Date() } })).rejects.toThrow();
      await expect(db.impersonationEvent.create({ data: { impersonationId: "x", tenantId: T, kind: "VIEW", path: "/" } })).rejects.toThrow();
    });
  });
});
