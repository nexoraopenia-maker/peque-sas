import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { ForbiddenError } from "@/lib/rbac";
import { BillingError, openCashSession, posSale } from "@/lib/billing/service";
import { changeTenantPlan } from "@/lib/superadmin/service";
import { getModuleHistory, setTenantModules } from "@/lib/superadmin/modules";
import { moduleSet, sortModules } from "@/lib/plans/modules";
import { PortalError, issueAccessCode } from "@/lib/portal/auth";
import { generatePortalCode } from "@/lib/portal/identity";

// Contra la base de pruebas (RUN_REMOTE_TESTS=1; la salvaguarda solo permite local o desarrollo).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
vi.setConfig({ testTimeout: 90_000 });
const tag = `__mod_${Date.now()}`;
let planA = "", planBig = "", A = "", B = "", SA = "", SAoff = "", ownA = "";
const tenants: string[] = [];
// V2-16: Cuentas, Carta y Cocina se heredan de Ludoteca/Cafetería en las listas antiguas y el panel los envía marcados con su padre.
// Estas pruebas de la Fase 3 se centran en los módulos de siempre: `set` imita al panel y `mods` devuelve los módulos efectivos sin esos tres.
const SUB = ["ACCOUNTS", "MENU", "KITCHEN"];
const mods = async (id: string) => sortModules(moduleSet((await db.tenant.findFirstOrThrow({ where: { id } })).modules)).filter((k) => !SUB.includes(k));
const set = (modules: unknown, tenantId = A, actorId = SA) => setTenantModules({ actorId, tenantId, modules: Array.isArray(modules)
  ? [...modules, ...(modules.includes("PLAYGROUND") ? ["ACCOUNTS"] : []), ...(modules.includes("POS") ? ["MENU", "KITCHEN"] : [])] : modules });

run("Fase 3: módulos por cliente (base de pruebas)", () => {
  beforeAll(async () => {
    planA = (await db.plan.create({ data: { name: `${tag}-A`, modules: ["PLAYGROUND"], maxUsers: 5 } })).id;
    planBig = (await db.plan.create({ data: { name: `${tag}-big`, modules: ["PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS", "TEACHER_BOARD", "REPORTS"], maxUsers: 5 } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId: planA, modules: ["PLAYGROUND"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId: planA, modules: ["PLAYGROUND"] } })).id;
    tenants.push(A, B);
    SA = (await db.user.create({ data: { email: `${tag}-sa@example.test`, name: "Súper Admin", role: "SUPERADMIN", tenantId: null, passwordHash: "x", mustChangePassword: false } })).id;
    SAoff = (await db.user.create({ data: { email: `${tag}-saoff@example.test`, name: "off", role: "SUPERADMIN", tenantId: null, passwordHash: "x", isActive: false } })).id;
    ownA = (await db.user.create({ data: { email: `${tag}-ownA@example.test`, name: "Dueña A", role: "OWNER", tenantId: A, passwordHash: "x", mustChangePassword: false } })).id;
  }, 120_000);
  afterAll(async () => {
    const w = { where: { tenantId: { in: tenants } } };
    await db.auditLog.deleteMany({ where: { OR: [{ tenantId: { in: tenants } }, { actorId: { in: [SA, SAoff, ownA] } }] } });
    for (const m of ["saleRefund", "cashMovement", "salePayment", "saleArea", "saleItem", "sale", "cashRegisterSession", "reservation", "stockConsumption", "stockMovementDetail", "purchaseItem", "purchase", "supplier", "recipeItem", "recipe", "productPriceChange", "productDetail", "productCategory", "stockMovement", "product", "parentAccessCode", "childGuardian", "guardian", "child"] as const) await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    await db.subscription.deleteMany(w); await db.saasInvoice.deleteMany(w);
    await db.user.deleteMany({ where: { OR: [{ tenantId: { in: tenants } }, { id: { in: [SA, SAoff] } }] } });
    await db.tenant.deleteMany({ where: { id: { in: tenants } } });
    await db.plan.deleteMany({ where: { id: { in: [planA, planBig] } } });
  }, 120_000);

  it("solo un SuperAdmin activo y global puede cambiar módulos", async () => {
    await expect(set(["PLAYGROUND", "DAYCARE"], A, ownA)).rejects.toBeInstanceOf(ForbiddenError);   // el dueño del propio establecimiento no puede
    await expect(set(["PLAYGROUND", "DAYCARE"], A, SAoff)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(set(["PLAYGROUND", "DAYCARE"], A, "no-existe")).rejects.toBeInstanceOf(ForbiddenError);
    expect(await mods(A)).toEqual(["PLAYGROUND"]);
    await expect(getModuleHistory(ownA, A)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("dependencias: activar sin el requerido se rechaza con un mensaje claro y no cambia nada", async () => {
    await expect(set(["PLAYGROUND", "SUBSCRIPTIONS"])).rejects.toThrow(/«Mensualidades» requiere «Guardería». Activa «Guardería» primero/);
    await expect(set(["PLAYGROUND", "TEACHER_BOARD"])).rejects.toThrow(/«Pizarra» requiere «Guardería»/);
    await expect(set(["PLAYGROUND", "AUTOMATIONS"])).rejects.toThrow(/«Automatizaciones \(chatbot y avisos\)» requiere «WhatsApp»/);
    expect(await mods(A)).toEqual(["PLAYGROUND"]);
    expect(await db.auditLog.count({ where: { tenantId: A, action: { startsWith: "superadmin.module." } } })).toBe(0);
  });

  it("entradas inválidas: sin cambios, módulos desconocidos, lista no válida, establecimiento inexistente", async () => {
    await expect(set(["PLAYGROUND"])).rejects.toThrow(/No hay cambios/);
    await expect(set(["PLAYGROUND", "HACK"])).rejects.toThrow(/desconocidos/);
    await expect(set("PLAYGROUND")).rejects.toThrow(/inválida/);
    await expect(set(null)).rejects.toBeInstanceOf(BillingError);
    await expect(set(["PLAYGROUND", "DAYCARE"], "no-existe")).rejects.toThrow(/no encontrado/);
    expect(await mods(A)).toEqual(["PLAYGROUND"]);
  });

  it("activar en conjunto es válido: queda ordenado y deja UNA fila de auditoría por módulo con quién, cuándo y de dónde", async () => {
    const r = await set(["SUBSCRIPTIONS", "DAYCARE", "PLAYGROUND"]);
    expect(r).toEqual({ enabled: ["DAYCARE", "SUBSCRIPTIONS"], disabled: [] });
    expect(await mods(A)).toEqual(["PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS"]);
    const rows = await db.auditLog.findMany({ where: { tenantId: A, action: "superadmin.module.enable" } });
    expect(rows).toHaveLength(2);
    for (const x of rows) { expect(x.actorId).toBe(SA); expect(x.createdAt.getTime()).toBeGreaterThan(Date.now() - 60_000); expect(x.metadata).toMatchObject({ source: "panel", template: "CUSTOM" }); }
    expect(rows.map((x) => (x.metadata as { module: string }).module).sort()).toEqual(["DAYCARE", "SUBSCRIPTIONS"]);
    const h = await getModuleHistory(SA, A);
    expect(h).toHaveLength(2);
    expect(h[0]).toMatchObject({ action: "enable", actor: `Súper Admin (${tag}-sa@example.test)`, source: "panel" });
    expect(h.map((x) => x.label).sort()).toEqual(["Guardería", "Mensualidades"]);
  });

  it("desactivar el requerido con dependientes activos se rechaza; juntos sí; los datos se conservan al desactivar", async () => {
    await expect(set(["PLAYGROUND", "SUBSCRIPTIONS"])).rejects.toThrow(/No se puede desactivar «Guardería» mientras «Mensualidades» esté activo. Desactívalo primero/);
    expect(await mods(A)).toEqual(["PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS"]);
    // datos de un módulo: reservas y productos
    await set(["PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS", "RESERVATIONS", "INVENTORY"]);
    const resv = await db.reservation.create({ data: { tenantId: A, serviceType: "LUDOTECA", contactName: "Cliente", date: "2026-12-31", startTime: "10:00", endTime: "11:00", attendees: 2, totalAmountCents: 1000, createdById: ownA } as never });
    const prod = await db.product.create({ data: { tenantId: A, name: `${tag}-p`, stock: 5, priceCents: 100 } });
    const off = await set(["PLAYGROUND"]);
    expect(off.disabled.sort()).toEqual(["DAYCARE", "INVENTORY", "RESERVATIONS", "SUBSCRIPTIONS"]);
    expect(await mods(A)).toEqual(["PLAYGROUND"]);
    expect(await db.reservation.findFirst({ where: { id: resv.id, tenantId: A } })).not.toBeNull();   // nada se borra
    expect((await db.product.findFirstOrThrow({ where: { id: prod.id } })).stock).toBe(5);
    await set(["PLAYGROUND", "RESERVATIONS", "INVENTORY"]);                                           // al volver a activar, todo sigue ahí
    expect(await db.reservation.count({ where: { tenantId: A } })).toBe(1);
    const disables = await db.auditLog.findMany({ where: { tenantId: A, action: "superadmin.module.disable" } });
    expect(disables.map((x) => (x.metadata as { module: string }).module).sort()).toEqual(["DAYCARE", "INVENTORY", "RESERVATIONS", "SUBSCRIPTIONS"]);
  });

  it("aislamiento: cambiar los módulos de A no toca a B ni deja rastro en su auditoría", async () => {
    expect(await mods(B)).toEqual(["PLAYGROUND"]);
    expect(await db.auditLog.count({ where: { tenantId: B, action: { startsWith: "superadmin.module." } } })).toBe(0);
    expect(await getModuleHistory(SA, B)).toEqual([]);
    const only = await getModuleHistory(SA, A);
    expect(only.length).toBeGreaterThan(0);
  });

  it("cambiar de plan reemplaza los módulos y lo deja auditado módulo por módulo (origen: plan)", async () => {
    await changeTenantPlan({ actorId: SA, tenantId: B, planId: planBig });
    expect((await mods(B)).sort()).toEqual(["DAYCARE", "PLAYGROUND", "REPORTS", "SUBSCRIPTIONS", "TEACHER_BOARD"]);
    const rows = await db.auditLog.findMany({ where: { tenantId: B, action: { startsWith: "superadmin.module." } } });
    expect(rows.length).toBe(4);
    for (const r of rows) expect(r.metadata).toMatchObject({ source: "plan" });
    expect(rows.every((r) => r.action === "superadmin.module.enable")).toBe(true);
    // un plan con módulos inconsistentes (dato heredado) no se puede aplicar
    const bad = await db.plan.create({ data: { name: `${tag}-bad`, modules: ["SUBSCRIPTIONS"] } });
    await expect(changeTenantPlan({ actorId: SA, tenantId: B, planId: bad.id })).rejects.toThrow(/inconsistentes/);
    await db.plan.delete({ where: { id: bad.id } });
  });

  it("cupones y puntos: sin «Marketing y fidelización» el servidor rechaza y no deja venta", async () => {
    await db.tenant.update({ where: { id: A }, data: { modules: ["PLAYGROUND", "INVENTORY"] } });
    await openCashSession(A, ownA, 0);
    const p = await db.product.create({ data: { tenantId: A, name: `${tag}-pm`, stock: 5, priceCents: 500 } });
    const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
    const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
    const line = [{ productId: p.id, quantity: 1 }];
    await expect(posSale({ tenantId: A, userId: ownA, lines: line, pay: cash, idempotencyKey: key(), promo: { couponCode: "PROMO10" } })).rejects.toThrow(/cupones y puntos.*no están activos/i);
    await expect(posSale({ tenantId: A, userId: ownA, lines: line, pay: cash, idempotencyKey: key(), promo: { redeemPoints: 10 } })).rejects.toThrow(/no están activos/);
    await expect(posSale({ tenantId: A, userId: ownA, lines: line, pay: cash, idempotencyKey: key(), promo: { guardianLookup: "12345678" } })).rejects.toThrow(/no están activos/);
    expect(await db.sale.count({ where: { tenantId: A } })).toBe(0);
    expect((await db.product.findFirstOrThrow({ where: { id: p.id } })).stock).toBe(5);              // sin rastro: ni venta ni descuento de stock
    await posSale({ tenantId: A, userId: ownA, lines: line, pay: cash, idempotencyKey: key() });         // una venta normal sigue funcionando
    expect(await db.sale.count({ where: { tenantId: A } })).toBe(1);
    await db.tenant.update({ where: { id: A }, data: { modules: ["PLAYGROUND", "INVENTORY", "MARKETING"] } });
    await expect(posSale({ tenantId: A, userId: ownA, lines: line, pay: cash, idempotencyKey: key(), promo: { couponCode: "NOEXISTE" } })).rejects.toThrow(/no válido/);   // con el módulo, el cupón se evalúa
  });

  it("portal de padres: sin el módulo no se emiten códigos de acceso", async () => {
    const code = generatePortalCode();
    await db.tenant.update({ where: { id: A }, data: { portalEnabled: true, portalCode: code, modules: ["PLAYGROUND"] } });
    const g = await db.guardian.create({ data: { tenantId: A, fullName: "Apoderada", dni: "45678912", phone: "999000111", phoneDigits: "51999000111" } });
    const c = await db.child.create({ data: { tenantId: A, fullName: "Niño" } });
    await db.childGuardian.create({ data: { tenantId: A, childId: c.id, guardianId: g.id, canPickup: true } });
    await expect(issueAccessCode({ tenantId: A, guardianId: g.id, createdById: ownA })).rejects.toBeInstanceOf(PortalError);
    await db.tenant.update({ where: { id: A }, data: { modules: ["PLAYGROUND", "PARENT_PORTAL"] } });
    const ok = await issueAccessCode({ tenantId: A, guardianId: g.id, createdById: ownA });
    expect(ok.code).toMatch(/^[A-Z0-9]{8}$/);
  });
});
