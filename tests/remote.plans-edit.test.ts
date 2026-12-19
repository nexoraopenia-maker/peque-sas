import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moduleSet, sortModules } from "@/lib/plans/modules";
import { db } from "@/lib/db";
import { ForbiddenError } from "@/lib/rbac";
import { createPlanFromTenant, previewPlanUpdate, updatePlan, updateTenantProfile } from "@/lib/superadmin/plans";

// V2-13: edición de planes y de los datos clave de un establecimiento (SuperAdmin), contra la base de pruebas (RUN_REMOTE_TESTS=1).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__pe_${Date.now()}`;
let SA = "", OWN = "", shared = "", demoPlan = "", T1 = "", T2 = "", D = "";
const raw = (over: Record<string, unknown> = {}) => ({ name: `${tag}-compartido`, modules: ["PLAYGROUND"], maxUsers: 5, storageMb: 500, botMonthlyReplies: 300, price: "99", billingPeriodDays: "30", ...over });

run("V2-13: editar planes y establecimientos (SuperAdmin)", () => {
  beforeAll(async () => {
    shared = (await db.plan.create({ data: { name: `${tag}-compartido`, modules: ["PLAYGROUND"], maxUsers: 5, priceCents: 9900 } })).id;
    demoPlan = (await db.plan.create({ data: { name: `${tag}-demo`, modules: ["PLAYGROUND", "INVENTORY"], maxUsers: 4, storageMb: 200, botMonthlyReplies: 100, isDemo: true } })).id;
    T1 = (await db.tenant.create({ data: { name: `${tag}-T1`, businessType: "t", planId: shared, modules: ["PLAYGROUND"] } })).id;
    T2 = (await db.tenant.create({ data: { name: `${tag}-T2`, businessType: "t", planId: shared, modules: ["PLAYGROUND"] } })).id;
    D = (await db.tenant.create({ data: { name: `${tag}-Demo`, businessType: "t", planId: demoPlan, status: "DEMO", modules: ["PLAYGROUND", "INVENTORY"] } })).id;
    SA = (await db.user.create({ data: { email: `${tag}-sa@example.test`, name: "SA", role: "SUPERADMIN", tenantId: null, passwordHash: "x", mustChangePassword: false } })).id;
    OWN = (await db.user.create({ data: { email: `${tag}-own@example.test`, name: "Own", role: "OWNER", tenantId: T1, passwordHash: "x", mustChangePassword: false } })).id;
    for (let i = 0; i < 3; i++) await db.user.create({ data: { email: `${tag}-u${i}@example.test`, name: `U${i}`, role: "RECEPTION", tenantId: T1, passwordHash: "x", mustChangePassword: false } });
    await db.saasInvoice.create({ data: { tenantId: T1, planId: shared, planName: `${tag}-compartido`, amountCents: 9900, periodStart: new Date(), periodEnd: new Date(Date.now() + 30 * 86_400_000), dueDate: new Date(Date.now() + 30 * 86_400_000), status: "PENDING" } });
  }, 120000);
  afterAll(async () => {
    const ids = [T1, T2, D];
    const logs = (await db.auditLog.findMany({ where: { OR: [{ tenantId: { in: ids } }, { actorId: SA }] }, select: { id: true } })).map((l) => l.id);
    await db.auditDiff.deleteMany({ where: { auditLogId: { in: logs } } });
    await db.auditLog.deleteMany({ where: { id: { in: logs } } });
    await db.saasInvoice.deleteMany({ where: { tenantId: { in: ids } } }); await db.subscription.deleteMany({ where: { tenantId: { in: ids } } });
    await db.user.deleteMany({ where: { OR: [{ tenantId: { in: ids } }, { id: SA }] } });
    await db.tenant.deleteMany({ where: { id: { in: ids } } });
    await db.plan.deleteMany({ where: { name: { startsWith: tag } } });
  }, 180000);

  it("solo el SuperAdmin: un propietario no puede editar planes ni establecimientos", async () => {
    await expect(updatePlan(OWN, shared, raw())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateTenantProfile(OWN, T1, { name: "x x x" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createPlanFromTenant(OWN, D, { name: "x", price: 0 })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("vista previa: muestra cambios, establecimientos afectados y bloquea bajar usuarios por debajo de los activos; no escribe nada", async () => {
    const p = await previewPlanUpdate(SA, shared, raw({ maxUsers: 3, price: "120", modules: ["PLAYGROUND", "INVENTORY"] }));
    expect(p.fields.map((f) => f.label)).toEqual(["Precio", "Usuarios máx."]);
    expect(p.modulesAdded).toEqual(["INVENTORY"]); expect(p.priceChanged).toBe(true);
    expect(p.tenants.map((t) => t.id).sort()).toEqual([T1, T2].sort());
    expect(p.blocked).toEqual([expect.stringContaining(`${tag}-T1 tiene 4 usuarios activos`)]);
    expect((await db.plan.findFirstOrThrow({ where: { id: shared } })).maxUsers).toBe(5);
    await expect(updatePlan(SA, shared, raw({ maxUsers: 3 }))).rejects.toThrow(/No se puede bajar el máximo de usuarios: .*T1 tiene 4 activos/);
  });

  it("guardar: actualiza el plan, sincroniza módulos de TODOS sus establecimientos (auditado) y anula los cobros pendientes con el precio viejo", async () => {
    const r = await updatePlan(SA, shared, raw({ price: "120", modules: ["PLAYGROUND", "INVENTORY"], botMonthlyReplies: 500 }));
    expect(r).toEqual({ changed: true, tenants: 2 });
    const plan = await db.plan.findFirstOrThrow({ where: { id: shared } });
    expect(plan).toMatchObject({ priceCents: 12000, botMonthlyReplies: 500 });
    for (const t of [T1, T2]) expect([...moduleSet((await db.tenant.findFirstOrThrow({ where: { id: t } })).modules)].sort()).toEqual(["INVENTORY", "PLAYGROUND"]);   // lista explícita (V2-16): exactamente lo del plan
    expect(await db.auditLog.count({ where: { tenantId: { in: [T1, T2] }, action: "superadmin.module.enable" } })).toBe(2);
    expect((await db.saasInvoice.findFirstOrThrow({ where: { tenantId: T1 } })).status).toBe("VOID");
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "superadmin.plan.update", entityId: shared } });
    expect(JSON.stringify(log.metadata)).toContain("Precio: S/ 99.00 → S/ 120.00");
    expect(await updatePlan(SA, shared, raw({ price: "120", modules: ["PLAYGROUND", "INVENTORY"], botMonthlyReplies: 500 }))).toEqual({ changed: false, tenants: 0 });   // sin cambios
    await expect(updatePlan(SA, shared, raw({ name: `${tag}-demo` }))).rejects.toThrow(/Ya existe un plan con ese nombre/);
    await expect(updatePlan(SA, shared, raw({ modules: ["TEACHER_BOARD"] }))).rejects.toThrow();                           // dependencia (Pizarra exige Guardería)
  });

  it("plan real desde una demo: copia sus módulos y límites, y queda elegible para convertirla", async () => {
    const id = await createPlanFromTenant(SA, D, { name: `${tag}-real`, price: "150", billingPeriodDays: 30 });
    expect(await db.plan.findFirstOrThrow({ where: { id } })).toMatchObject({ isDemo: false, priceCents: 15000, maxUsers: 4, storageMb: 200, botMonthlyReplies: 100 });
    expect(sortModules(moduleSet((await db.plan.findFirstOrThrow({ where: { id } })).modules))).toEqual(sortModules(["PLAYGROUND", "ACCOUNTS", "INVENTORY"]));   // copia los módulos EFECTIVOS de la demo (Cuentas heredada de Ludoteca)
    await expect(createPlanFromTenant(SA, D, { name: `${tag}-real`, price: 0 })).rejects.toThrow(/Ya existe un plan/);
  });

  it("datos del establecimiento: auditados con valor anterior y nuevo; límites solo con plan exclusivo; RUC único", async () => {
    await updateTenantProfile(SA, D, { name: `${tag}-Demo Renombrada`, legalName: "Demo SAC", ruc: "20123456789", phone: "987654321", address: "Av. Siempre Viva 123", maxUsers: "6", storageMb: "300", botMonthlyReplies: "150" });
    expect(await db.tenant.findFirstOrThrow({ where: { id: D } })).toMatchObject({ name: `${tag}-Demo Renombrada`, ruc: "20123456789" });
    expect(await db.plan.findFirstOrThrow({ where: { id: demoPlan } })).toMatchObject({ maxUsers: 6, storageMb: 300, botMonthlyReplies: 150 });
    const diffs = await db.auditDiff.findMany({ where: { tenantId: D } });
    expect(diffs.find((x) => x.field === "name")).toMatchObject({ beforeValue: `${tag}-Demo`, afterValue: `${tag}-Demo Renombrada` });
    expect(diffs.find((x) => x.field === "maxUsers")).toMatchObject({ beforeValue: "4", afterValue: "6" });
    await expect(updateTenantProfile(SA, T1, { name: `${tag}-T1`, maxUsers: "10" })).rejects.toThrow(/compartido|comparten 2 establecimientos/);
    await expect(updateTenantProfile(SA, T1, { name: `${tag}-T1`, ruc: "20123456789" })).rejects.toThrow(/RUC ya pertenece/);
    await expect(updateTenantProfile(SA, T1, { name: `${tag}-T1`, ruc: "123" })).rejects.toThrow(/RUC inválido/);
    await expect(updateTenantProfile(SA, D, { name: `${tag}-Demo Renombrada`, maxUsers: "0" })).rejects.toThrow();
  });
});
