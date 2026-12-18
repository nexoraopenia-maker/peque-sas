import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { openCashSession, getOpenSession, posSale, closeCashSession } from "@/lib/billing/service";
import { schemaStatus } from "@/lib/db/schema";
import { areaReport } from "@/lib/pos/report";
import { createOrder, advanceOrder, kitchenBoard } from "@/lib/pos/orders";
import { saveTable } from "@/lib/pos/tables";
import { settleTab, splitTab, mergeTabs, tabDetail } from "@/lib/pos/tabs";
import { saveMethod, listMethods } from "@/lib/pos/payments";
import { registerCashMovement, refundSale } from "@/lib/pos/drawer";
import { limaDate } from "@/lib/utils/date";

// ENSAYO de la migración 0028 (POS, caja por áreas, comandas, cocina y mesas) sobre una copia anonimizada de producción
// (REHEARSAL_DB=1 y TURSO_DATABASE_URL=file:… de la copia). Recorre el establecimiento REAL de la copia. Solo escribe en la copia.
const run = process.env.REHEARSAL_DB === "1" && (process.env.TURSO_DATABASE_URL ?? "").startsWith("file:") ? describe : describe.skip;
const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);
const key = () => `ens28-${Math.random().toString(36).slice(2)}`;
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };

run("Ensayo 0028 sobre la copia anonimizada de producción", () => {
  it("la base es la copia, sin migraciones pendientes, y los 107 modelos (95 + 12 nuevos, más los de migraciones posteriores) se consultan sin error", async () => {
    expect(process.env.TURSO_DATABASE_URL).toMatch(/^file:/);
    expect(await schemaStatus()).toMatchObject({ ok: true, pending: [] });
    const names = Object.keys(Prisma.ModelName);
    expect(names.length).toBeGreaterThanOrEqual(107);   // 95 + 12 de la 0028 (+ los de migraciones posteriores, que se ensayan en su propio archivo)
    for (const m of names) await expect((db as unknown as Record<string, { count: () => Promise<number> }>)[lower(m)]!.count(), m).resolves.toBeTypeOf("number");
  });

  it("las ventas reales de la copia (anteriores a la migración) siguen en el reporte por áreas y medios, que suma exactamente lo vendido", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const sales = await db.sale.aggregate({ where: { tenantId: t.id }, _sum: { totalCents: true }, _count: true });
    expect(await db.saleArea.count({ where: { tenantId: t.id } })).toBe(0);                    // la migración no inventa datos
    const first = await db.sale.aggregate({ where: { tenantId: t.id }, _min: { createdAt: true } });
    const rep = await areaReport(t.id, limaDate(first._min.createdAt ?? new Date()), limaDate());
    expect(rep.salesCents).toBe(sales._sum.totalCents ?? 0); expect(rep.salesCount).toBe(sales._count);
    expect(rep.areas.reduce((n, a) => n + a.salesCents, 0)).toBe(rep.salesCents);
    expect(rep.methods.reduce((n, m) => n + m.cents, 0)).toBe(rep.salesCents);
  });

  it("medios configurables, mesas, comanda con receta/inventario real, división y unión de cuentas, cobro mixto, retiro, devolución y cierre sobre el establecimiento real", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const user = await db.user.findFirstOrThrow({ where: { tenantId: t.id, role: "OWNER" } });
    if (!(await getOpenSession(t.id))) await openCashSession(t.id, user.id, 20_000);
    const product = await db.product.findFirstOrThrow({ where: { tenantId: t.id, isActive: true, stock: { gte: 10 } }, orderBy: { createdAt: "asc" } });
    const before = product.stock;
    await saveMethod(t.id, user.id, { code: "link", label: "Link de pago", base: "TARJETA", requiresReference: true, isActive: true });
    expect((await listMethods(t.id)).map((m) => m.code)).toContain("LINK");
    const table = await saveTable(t.id, user.id, { name: "ENS-1", zone: null, capacity: 4, posX: 10, posY: 10, shape: "SQUARE" });
    const o = await createOrder({ tenantId: t.id, userId: user.id, service: { kind: "TABLE", tableId: table }, items: [{ productId: product.id, quantity: 2 }, { productId: product.id, quantity: 1, notes: "aparte" }], idempotencyKey: key() });
    expect((await db.product.findFirstOrThrow({ where: { id: product.id } })).stock).toBe(before - 3);
    expect((await kitchenBoard(t.id)).some((c) => c.id === o.orderId)).toBe(true);
    await advanceOrder({ tenantId: t.id, userId: user.id, orderId: o.orderId });
    const d = (await tabDetail(t.id, o.accountId))!;
    const sp = await splitTab(t.id, user.id, o.accountId, [d.lines[0]!.id]);
    await mergeTabs(t.id, user.id, sp.accountId, o.accountId);
    expect((await tabDetail(t.id, o.accountId))!.lines.filter((l) => !l.voidedAt)).toHaveLength(d.lines.length);
    const total = (await tabDetail(t.id, o.accountId))!.totalCents;
    const s = await settleTab({ tenantId: t.id, userId: user.id, accountId: o.accountId, idempotencyKey: key(), pay: { ...cash, lines: [{ code: "LINK", amountCents: Math.max(1, Math.floor(total / 2)), reference: "ENS-OP" }, { code: "EFECTIVO", amountCents: null }] } });
    expect(s.totalCents).toBe(total);
    expect((await db.product.findFirstOrThrow({ where: { id: product.id } })).stock).toBe(before - 3);        // cobrar no descuenta otra vez
    await registerCashMovement({ tenantId: t.id, userId: user.id, authorizedById: user.id, type: "WITHDRAWAL", amountCents: 100, reason: "Ensayo de retiro", idempotencyKey: key() });
    await refundSale({ tenantId: t.id, userId: user.id, authorizedById: user.id, saleId: s.saleId, methodCode: "TARJETA", amountCents: 100, reason: "Ensayo de devolución", idempotencyKey: key() });
    const rep = await areaReport(t.id, limaDate(), limaDate());
    expect(rep.refundsCents).toBe(100); expect(rep.withdrawals).toBe(100);
    const close = await closeCashSession(t.id, user.id, 0);
    expect(close.expectedCashCents).toBeGreaterThanOrEqual(0);
    await posSale({ tenantId: t.id, userId: user.id, lines: [], pay: cash, idempotencyKey: key() }).catch((e) => expect(String(e.message)).toMatch(/Cantidades inválidas|turno/));
  });
});
