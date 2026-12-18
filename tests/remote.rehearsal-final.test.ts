import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { schemaStatus } from "@/lib/db/schema";
import { openCashSession, getOpenSession } from "@/lib/billing/service";
import { areaReport } from "@/lib/pos/report";
import { limaDate } from "@/lib/utils/date";
import { MODULE_KEYS } from "@/lib/plans/modules";
import { savePlan, sellMembership, membershipDetail } from "@/lib/memberships/service";
import { saveWorkshop, addSlot, generateSessions, enrollChild } from "@/lib/workshops/service";
import { getSettings, publicMenu, saveSettings, loadProduct, placeQrOrder } from "@/lib/menu/service";
import { seedDemoMenu } from "@/lib/menu/demo";
import { defaultSelection } from "@/lib/menu/engine";
import { auditChange } from "@/lib/audit";
import { loadOverrides } from "@/lib/rbac/overrides";
import { setUserPermissions } from "@/lib/rbac/user-permissions";
import { hasPermission } from "@/lib/rbac/permissions";

// ENSAYO FINAL 0026→0033 sobre la copia anonimizada de producción (REHEARSAL_DB=1 y TURSO_DATABASE_URL=file:… de la copia ya migrada).
// Recorre el establecimiento REAL de la copia con las funciones nuevas (membresías, talleres, carta QR, permisos por usuario y auditoría).
// Solo escribe en la copia. No imprime datos personales.
const run = process.env.REHEARSAL_DB === "1" && (process.env.TURSO_DATABASE_URL ?? "").startsWith("file:") ? describe : describe.skip;
const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);
const key = () => `ensfin-${Math.random().toString(36).slice(2)}-xxxxxxxx`;
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };

run("Ensayo final 0026→0033 sobre la copia anonimizada de producción", () => {
  it("la base es la copia, sin migraciones pendientes, y todos los modelos del esquema se consultan sin error", async () => {
    expect(process.env.TURSO_DATABASE_URL).toMatch(/^file:/);
    expect(await schemaStatus()).toMatchObject({ ok: true, pending: [] });
    const names = Object.keys(Prisma.ModelName);
    expect(names.length).toBeGreaterThanOrEqual(129);
    for (const m of names) await expect((db as unknown as Record<string, { count: () => Promise<number> }>)[lower(m)]!.count(), m).resolves.toBeTypeOf("number");
  });

  it("las ventas reales anteriores a la migración siguen sumando exactamente lo vendido y las tablas nuevas nacieron vacías", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const sales = await db.sale.aggregate({ where: { tenantId: t.id }, _sum: { totalCents: true }, _count: true });
    const first = await db.sale.aggregate({ where: { tenantId: t.id }, _min: { createdAt: true } });
    const rep = await areaReport(t.id, limaDate(first._min.createdAt ?? new Date()), limaDate());
    expect(rep.salesCents).toBe(sales._sum.totalCents ?? 0); expect(rep.salesCount).toBe(sales._count);
    expect(await db.userPermission.count()).toBe(0); expect(await db.auditDiff.count()).toBe(0); expect(await db.menuSettings.count()).toBe(0);
  });

  it("membresías: plan, venta en caja a un menor real, saldo y movimiento en el historial", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    await db.tenant.update({ where: { id: t.id }, data: { modules: MODULE_KEYS as never } });                // solo en la copia: habilita todo para recorrerlo
    const user = await db.user.findFirstOrThrow({ where: { tenantId: t.id, role: "OWNER" } });
    const child = await db.child.findFirstOrThrow({ where: { tenantId: t.id } });
    if (!(await getOpenSession(t.id))) await openCashSession(t.id, user.id, 20_000);
    const planId = await savePlan(t.id, user.id, null, { name: `Ensayo ${key()}`.slice(0, 40), kind: "VISITS", price: "150", durationDays: "", visitsIncluded: "10", hoursIncluded: "", minutesPerVisit: "", productCredit: "", discountPercent: "0", maxChildren: "1", weekdays: "", benefits: "", restrictions: "" } as never);
    const k = key();
    const s = await sellMembership({ tenantId: t.id, userId: user.id, planId, childIds: [child.id], pay: cash, idempotencyKey: k });
    expect(s.duplicate).toBe(false); expect(s.saleId).toBeTruthy();
    expect(await sellMembership({ tenantId: t.id, userId: user.id, planId, childIds: [child.id], pay: cash, idempotencyKey: k })).toMatchObject({ membershipId: s.membershipId, duplicate: true });   // doble envío: no vende dos veces
    const d = await membershipDetail(t.id, s.membershipId);
    expect(d).toBeTruthy();
    expect(await db.membershipLedger.count({ where: { tenantId: t.id, membershipId: s.membershipId } })).toBeGreaterThanOrEqual(1);
    expect(Number((await db.saleArea.aggregate({ where: { tenantId: t.id, saleId: s.saleId! }, _sum: { amountCents: true } }))._sum.amountCents)).toBe(15_000);
  });

  it("talleres: horario, sesiones sin duplicar e inscripción cobrada de un menor real", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const user = await db.user.findFirstOrThrow({ where: { tenantId: t.id, role: "OWNER" } });
    const child = await db.child.findFirstOrThrow({ where: { tenantId: t.id }, orderBy: { createdAt: "desc" } });
    const w = await saveWorkshop(t.id, user.id, null, { name: `Taller ${key()}`.slice(0, 40), category: "ARTE", minAgeYears: "", maxAgeYears: "", capacity: "5", durationMinutes: "60", price: "40", dropInPrice: "", description: "", objectives: "", materials: "", responsibleName: "", responsibleUserId: "" } as never);
    const wd = new Date(`${limaDate()}T12:00:00Z`).getUTCDay();
    await addSlot(t.id, user.id, w, wd, "16:00");
    const g1 = await generateSessions(t.id, user.id, w, 2);
    expect(g1.created).toBeGreaterThanOrEqual(2);
    expect(await generateSessions(t.id, user.id, w, 2)).toMatchObject({ created: 0, skipped: g1.created });
    const e = await enrollChild({ tenantId: t.id, userId: user.id, workshopId: w, childId: child.id, pay: cash, idempotencyKey: key() });
    expect(e).toMatchObject({ status: "ACTIVE" }); expect(e.saleId).toBeTruthy();
    expect(Number((await db.saleArea.findFirstOrThrow({ where: { tenantId: t.id, saleId: e.saleId!, areaKey: "TALLERES" } })).amountCents)).toBe(4000);
  });

  it("carta QR: se publica, se carga el ejemplo, se arma un plato con precio del servidor y el pedido por QR no descuenta inventario hasta confirmarse", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const user = await db.user.findFirstOrThrow({ where: { tenantId: t.id, role: "OWNER" } });
    expect(await getSettings(t.id)).toBeNull(); expect(await publicMenu("ensayo-carta")).toBeNull();
    await saveSettings(t.id, user.id, { slug: "ensayo-carta", enabled: true, title: "", tagline: "", primaryColor: "#0f766e", accentColor: "#f59e0b", orderingEnabled: true, takeawayEnabled: true, contactPhone: "", note: "" });
    const demo = await seedDemoMenu(t.id, user.id);
    expect(demo.created.length).toBe(8); expect(demo.skipped).toEqual([]);                                    // con 0031 y 0032: las tres plantillas nuevas se cargan
    expect((await publicMenu("ensayo-carta"))!.items.length).toBe(8);
    const burger = await db.product.findFirstOrThrow({ where: { tenantId: t.id, name: "Hamburguesa armable" } });
    const lp = (await loadProduct(t.id, burger.id))!;
    const stockBefore = (await db.product.findMany({ where: { tenantId: t.id }, select: { id: true, stock: true }, orderBy: { id: "asc" } })).map((p) => `${p.id}:${p.stock}`);
    const k = key();
    const r = await placeQrOrder({ slug: "ensayo-carta", items: [{ productId: burger.id, quantity: 1, selections: defaultSelection(lp.config) }], customerName: "Cliente Ensayo", phone: "987000111", notes: "", idempotencyKey: k });
    expect(r.duplicate).toBe(false); expect(r.totalCents).toBeGreaterThan(0);
    expect(await placeQrOrder({ slug: "ensayo-carta", items: [{ productId: burger.id, quantity: 1, selections: defaultSelection(lp.config) }], customerName: "Cliente Ensayo", phone: "987000111", notes: "", idempotencyKey: k })).toMatchObject({ orderId: r.orderId, duplicate: true });
    expect((await db.product.findMany({ where: { tenantId: t.id }, select: { id: true, stock: true }, orderBy: { id: "asc" } })).map((p) => `${p.id}:${p.stock}`)).toEqual(stockBefore);
  });

  it("permisos por usuario y auditoría: la excepción rige, queda con valor anterior y nuevo, y un secreto se enmascara", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const owner = await db.user.findFirstOrThrow({ where: { tenantId: t.id, role: "OWNER" } });
    const recep = await db.user.create({ data: { email: `ensfin-${Date.now()}@example.test`, name: "Recepción ensayo", role: "RECEPTION", tenantId: t.id, passwordHash: "x" } });
    expect(hasPermission("RECEPTION", "cash:use", await loadOverrides(t.id, recep.id))).toBe(true);
    const r = await setUserPermissions({ tenantId: t.id, actor: { id: owner.id, role: "OWNER" }, userId: recep.id, desired: { "cash:use": "DENY" } });
    expect(r.changes).toBe(1);
    expect(hasPermission("RECEPTION", "cash:use", await loadOverrides(t.id, recep.id))).toBe(false);
    const a = await auditChange({ tenantId: t.id, actorId: owner.id, action: "ensayo.final", entity: "Thing", entityId: "t1", before: { a: 1, passwordHash: "zzz" }, after: { a: 2, passwordHash: "yyy" } });
    const rows = await db.auditDiff.findMany({ where: { auditLogId: a.id! }, orderBy: { field: "asc" } });
    expect(rows.map((x) => [x.field, x.beforeValue, x.afterValue])).toEqual([["a", "1", "2"], ["passwordHash", "••••••", "••••••"]]);
  });
});
