import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { getDashboard } from "@/lib/dashboard/service";
import { dashboardPlan } from "@/lib/dashboard/pure";
import { MODULE_KEYS } from "@/lib/plans/modules";
import { limaDate } from "@/lib/utils/date";
import { addDays } from "@/lib/reservations/calendar";

// Contra la base de pruebas (RUN_REMOTE_TESTS=1; la salvaguarda solo la permite local o de desarrollo).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
vi.setConfig({ testTimeout: 60_000 });
const tag = `__dash_${Date.now()}`;
const today = limaDate();
let planId = "", A = "", B = "", uA = "", uB = "";
const tenants: string[] = [];
const ALL = new Set(dashboardPlan("OWNER", MODULE_KEYS).widgets);

async function seedTenant(label: string) {
  const t = await db.tenant.create({ data: { name: `${tag}-${label}`, businessType: "t", planId, modules: [...MODULE_KEYS], playgroundCapacity: 12, daycareCapacity: 7 } });
  tenants.push(t.id);
  const u = await db.user.create({ data: { email: `${tag}-${label}@example.test`, name: label, role: "OWNER", tenantId: t.id, passwordHash: "x", mustChangePassword: false } });
  return { id: t.id, user: u.id };
}

run("dashboard: datos por establecimiento (aislamiento)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: `${tag}-plan`, modules: ["PLAYGROUND", "DAYCARE"] } })).id;
    const a = await seedTenant("A"), b = await seedTenant("B");
    A = a.id; B = b.id; uA = a.user; uB = b.user;
    const resv = (tenantId: string, date: string, over: Record<string, unknown> = {}) => db.reservation.create({ data: { tenantId, serviceType: "LUDOTECA", contactName: "Cliente", date, startTime: "10:00", endTime: "11:00", attendees: 3, totalAmountCents: 1000, createdById: tenantId === A ? uA : uB, ...over } as never });
    // A: 2 reservas hoy (1 cancelada no cuenta ya que es una más), 1 cumpleaños en 3 días y 1 evento en 20 días; B: 5 reservas hoy
    await resv(A, today); await resv(A, today, { startTime: "12:00", endTime: "13:00", status: "CONFIRMED" }); await resv(A, today, { status: "CANCELLED" });
    await resv(A, addDays(today, 3), { serviceType: "CUMPLEANOS" }); await resv(A, addDays(today, 20), { serviceType: "EVENTO" });
    for (let i = 0; i < 5; i++) await resv(B, today, { startTime: `1${i}:00`, endTime: `1${i}:30` });
    // Cajas y ventas: A vende 1000 + 500 hoy y 700 ayer; B vende 9999 hoy
    const cash = async (tenantId: string, userId: string) => (await db.cashRegisterSession.create({ data: { tenantId, openingBalanceCents: 0, openedById: userId } })).id;
    const cA = await cash(A, uA), cB = await cash(B, uB);
    const sale = (tenantId: string, sessionId: string, userId: string, totalCents: number, createdAt?: Date) => db.sale.create({ data: { tenantId, cashRegisterSessionId: sessionId, kind: "POS", totalCents, cashCents: totalCents, createdById: userId, ...(createdAt ? { createdAt } : {}) } });
    await sale(A, cA, uA, 1000); await sale(A, cA, uA, 500); await sale(A, cA, uA, 700, new Date(Date.now() - 36 * 3600_000)); await sale(B, cB, uB, 9999);
    // Stock bajo: A 2 de 3 productos; B 1
    for (const [t, s, m] of [[A, 0, 5], [A, 9, 10], [A, 50, 5], [B, 0, 1]] as const) await db.product.create({ data: { tenantId: t, name: `${tag}-p${s}${m}`, stock: s, minStock: m } });
    // Cumpleaños: A tiene un niño que cumple en 2 días; B uno que cumple hoy
    const bd = (offset: number) => new Date(`${addDays(today, offset).replace(/^\d{4}/, "2020")}T00:00:00Z`);
    await db.child.create({ data: { tenantId: A, fullName: `${tag} Niño A`, birthDate: bd(2) } });
    await db.child.create({ data: { tenantId: B, fullName: `${tag} Niño B`, birthDate: bd(0) } });
  }, 120_000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: tenants } } };
    await db.auditLog.deleteMany({ where: { OR: [{ tenantId: { in: tenants } }, { actorId: { in: [uA, uB] } }] } });
    for (const m of ["saleRefund", "cashMovement", "salePayment", "saleArea", "sale", "cashRegisterSession", "reservation", "product", "child"] as const) await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    await db.user.deleteMany(w); await db.tenant.deleteMany({ where: { id: { in: tenants } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120_000);

  it("cada establecimiento ve solo sus cifras", async () => {
    const [a, b] = await Promise.all([getDashboard(A, ALL), getDashboard(B, ALL)]);
    expect(a.revenue).toEqual({ totalCents: 1500, sales: 2 });          // la venta de ayer y la de B no cuentan
    expect(b.revenue).toEqual({ totalCents: 9999, sales: 1 });
    expect(a.reservations!.total).toBe(2); expect(b.reservations!.total).toBe(5); // la cancelada no cuenta
    expect(a.reservations!.items.every((r) => r.contactName === "Cliente")).toBe(true);
    expect(a.stock!.low).toBe(2); expect(b.stock!.low).toBe(1);
    expect(a.playgroundPresent).toEqual({ present: 0, capacity: 12 }); expect(a.daycarePresent).toEqual({ present: 0, capacity: 7 });
  });
  it("eventos: solo cumpleaños/eventos de los próximos 7 días, del propio establecimiento", async () => {
    const a = await getDashboard(A, ALL), b = await getDashboard(B, ALL);
    expect(a.events!.map((e) => e.serviceType)).toEqual(["CUMPLEANOS"]); // el EVENTO a 20 días queda fuera
    expect(b.events).toEqual([]);
  });
  it("cumpleaños: cada uno ve solo a sus niños", async () => {
    const a = await getDashboard(A, ALL), b = await getDashboard(B, ALL);
    expect(a.birthdays!.map((x) => [x.name, x.inDays])).toEqual([[`${tag} Niño A`, 2]]);
    expect(b.birthdays!.map((x) => [x.name, x.inDays])).toEqual([[`${tag} Niño B`, 0]]);
  });
  it("caja: refleja el turno abierto de su establecimiento", async () => {
    const a = await getDashboard(A, ALL);
    expect(a.cash).toMatchObject({ open: true, shiftSales: 3, shiftSalesCents: 2200 });
  });
  it("solo calcula los widgets permitidos: un docente nunca consulta dinero", async () => {
    const teacher = dashboardPlan("TEACHER", MODULE_KEYS);
    const d = await getDashboard(A, teacher.widgets);
    expect(d.revenue).toBeUndefined(); expect(d.cash).toBeUndefined(); expect(d.overdue).toBeUndefined(); expect(d.stock).toBeUndefined();
    expect(d.reservations).toBeDefined();
  });
});
