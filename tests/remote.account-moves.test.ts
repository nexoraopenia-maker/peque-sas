import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { db } from "@/lib/db";
import { openCashSession } from "@/lib/billing/service";
import { saveTable } from "@/lib/pos/tables";
import { createOrder } from "@/lib/pos/orders";
import { chargeTabTo, mergeTabs, settleTab, splitTab, tabDetail } from "@/lib/pos/tabs";
import { insertSessionIfCapacity } from "@/lib/playground/checkin";
import { ROLE_PERMISSIONS, hasPermission, tenantCan } from "@/lib/rbac/permissions";

// AUDITORÍA de la migración 0028 a nivel de APLICACIÓN: los tres caminos que mueven cargos (dividir, unir y pasar a la cuenta de un menor/evento) dejan su registro y su
// auditoría atribuidos a quien los hizo, no cruzan establecimientos, no tocan cuentas cobradas, resisten la concurrencia y exigen permiso y módulo.
// (Los disparadores en SQL crudo se prueban en tests/migration-0028-triggers.test.ts.)
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__mv_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uR = "", uB = "", rateId = "", n = 0;
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const mkProduct = (t: string, name: string, price = 1000) => db.product.create({ data: { tenantId: t, name, stock: 500, priceCents: price, unit: "unidad", isActive: true } });
const table = (t: string, u: string, name: string) => saveTable(t, u, { name, zone: "Salón", capacity: 4, posX: 5, posY: 5, shape: "SQUARE" });
let prod: { id: string }, prodB: { id: string };
/** Cuenta de mesa con `k` cargos (una comanda por unidad para tener k líneas) */
async function tab(t: string, u: string, k: number, name: string) {
  const tb = await table(t, u, name);
  const o = await createOrder({ tenantId: t, userId: u, service: { kind: "TABLE", tableId: tb }, items: Array.from({ length: k }, (_, i) => ({ productId: (t === B ? prodB : prod).id, quantity: 1, notes: `n${i}` })), idempotencyKey: key() });
  return { accountId: o.accountId, lines: (await tabDetail(t, o.accountId))!.lines.map((l) => l.id) };
}
const moves = (t: string, ids: string[]) => db.accountMove.findMany({ where: { tenantId: t, lineId: { in: ids } }, orderBy: { createdAt: "asc" } });
const audits = (t: string, action: string, entityId: string) => db.auditLog.findMany({ where: { tenantId: t, action, entityId } });

run("0028: mover cargos entre cuentas (aplicación, base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "POS"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "POS"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Admin", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    uR = (await db.user.create({ data: { email: `${tag}-r@example.test`, name: "Rosa Recepción", role: "RECEPTION", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "Beto", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    rateId = (await db.playgroundRate.create({ data: { tenantId: A, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } })).id;
    prod = await mkProduct(A, "Gaseosa"); prodB = await mkProduct(B, "Gaseosa B");
    await openCashSession(A, uA, 10_000); await openCashSession(B, uB, 10_000);
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["saleRefund", "cashMovement", "salePayment", "saleArea", "productArea", "posOrderEvent", "posOrderItem", "posOrder", "tabInfo", "accountMove", "stockConsumption", "stockMovementDetail", "recipeItem", "recipe", "productPriceChange", "productDetail", "productCategory", "accountLine", "account", "diningTable", "paymentMethodConfig", "saleItem", "sale", "playgroundConsumption", "playgroundSession", "playgroundRate", "child", "stockMovement", "product", "cashRegisterSession", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("dividir y unir dejan UN registro por cargo (tipo, origen, destino y quién) y una entrada de auditoría atribuida a quien lo hizo", async () => {
    const t = await tab(A, uR, 3, "MV-1");
    const sp = await splitTab(A, uR, t.accountId, [t.lines[0]!, t.lines[1]!]);
    const m1 = await moves(A, [t.lines[0]!, t.lines[1]!]);
    expect(m1).toHaveLength(2);
    for (const m of m1) expect(m).toMatchObject({ kind: "SPLIT", fromAccountId: t.accountId, toAccountId: sp.accountId, userId: uR, tenantId: A });
    expect((await audits(A, "tab.split", t.accountId))[0]).toMatchObject({ actorId: uR });
    const mg = await mergeTabs(A, uA, sp.accountId, t.accountId);
    expect(mg.lines).toBe(2);
    const m2 = await moves(A, [t.lines[0]!, t.lines[1]!]);
    expect(m2).toHaveLength(4);                                                      // 2 al dividir + 2 al unir, nada duplicado
    expect(m2.filter((m) => m.kind === "MERGE" && m.userId === uA)).toHaveLength(2);
    expect((await audits(A, "tab.merge", t.accountId))[0]).toMatchObject({ actorId: uA });
    expect((await tabDetail(A, t.accountId))!.lines.map((l) => l.id).sort()).toEqual([...t.lines].sort());
  }, 120000);

  it("pasar una cuenta a la de un menor deja el registro de cada cargo y su auditoría; el menor la cobra con su salida", async () => {
    const child = await db.child.create({ data: { tenantId: A, fullName: `niño-${++n}` } });
    const sid = await insertSessionIfCapacity(db, { tenantId: A, childId: child.id, rateId, braceletCode: `M${n}`, userId: uA, contractedMinutes: 60, basePriceCents: 2000, extraMinuteCents: 50 });
    const t = await tab(A, uA, 2, "MV-2");
    const r = await chargeTabTo(A, uR, t.accountId, { type: "SESSION", id: sid! });
    expect(r.lines).toBe(2);
    const mv = await moves(A, t.lines);
    expect(mv).toHaveLength(2); for (const m of mv) expect(m).toMatchObject({ kind: "MERGE", userId: uR, fromAccountId: t.accountId });
    expect((await audits(A, "tab.charge_to", t.accountId))[0]).toMatchObject({ actorId: uR });
    expect((await db.account.findFirstOrThrow({ where: { id: t.accountId } })).status).toBe("CLOSED");
  }, 120000);

  it("otro establecimiento no puede mover, unir ni pasar cuentas ajenas, y no se mueve ni se registra nada", async () => {
    const t = await tab(A, uA, 2, "MV-3"), tb = await tab(B, uB, 2, "MV-3B");
    const before = await db.accountMove.count({ where: { tenantId: { in: [A, B] } } });
    await expect(splitTab(B, uB, t.accountId, [t.lines[0]!])).rejects.toThrow();
    await expect(mergeTabs(B, uB, t.accountId, tb.accountId)).rejects.toThrow(/Cuenta no encontrada/);
    await expect(mergeTabs(A, uA, t.accountId, tb.accountId)).rejects.toThrow(/Cuenta no encontrada/);        // la de destino es de otro establecimiento
    await expect(mergeTabs(A, uA, tb.accountId, t.accountId)).rejects.toThrow(/Cuenta no encontrada/);        // la de origen es de otro
    await expect(chargeTabTo(B, uB, t.accountId, { type: "SESSION", id: "inexistente" })).rejects.toThrow();
    expect(await db.accountMove.count({ where: { tenantId: { in: [A, B] } } })).toBe(before);
    expect((await tabDetail(A, t.accountId))!.lines.map((l) => l.id).sort()).toEqual([...t.lines].sort());
    expect((await tabDetail(B, tb.accountId))!.lines.map((l) => l.id).sort()).toEqual([...tb.lines].sort());
  }, 120000);

  it("una cuenta ya cobrada o cerrada no admite dividir, unir ni pasar, y sus cargos quedan en su sitio", async () => {
    const t = await tab(A, uA, 2, "MV-4"), otra = await tab(A, uA, 1, "MV-4b");
    await settleTab({ tenantId: A, userId: uA, accountId: t.accountId, idempotencyKey: key(), pay: cash });
    const before = await db.accountMove.count({ where: { tenantId: A } });
    await expect(splitTab(A, uA, t.accountId, [t.lines[0]!])).rejects.toThrow(/ya está cerrada|no encontrada/i);
    await expect(mergeTabs(A, uA, t.accountId, otra.accountId)).rejects.toThrow(/ya está cerrada/);
    await expect(mergeTabs(A, uA, otra.accountId, t.accountId)).rejects.toThrow(/ya está cerrada/);
    await expect(chargeTabTo(A, uA, t.accountId, { type: "SESSION", id: "x" })).rejects.toThrow();
    expect(await db.accountMove.count({ where: { tenantId: A } })).toBe(before);
    // y la base lo impide aunque el código fallara: el cargo de una cuenta cerrada no se mueve
    await expect(db.accountMove.create({ data: { tenantId: A, lineId: t.lines[0]!, fromAccountId: t.accountId, toAccountId: otra.accountId, kind: "MERGE", userId: uA } }).then(() => db.accountLine.updateMany({ where: { id: t.lines[0]!, tenantId: A }, data: { accountId: otra.accountId } }))).rejects.toThrow();
    expect((await db.accountLine.findFirstOrThrow({ where: { id: t.lines[0]! } })).accountId).toBe(t.accountId);
  }, 120000);

  it("concurrencia: dos uniones simultáneas de la misma cuenta a destinos distintos — gana UNA, los cargos no se duplican ni se pierden y no quedan registros de más", async () => {
    const from = await tab(A, uA, 3, "MV-5"), x = await tab(A, uA, 1, "MV-5x"), y = await tab(A, uA, 1, "MV-5y");
    const res = await Promise.allSettled([mergeTabs(A, uA, from.accountId, x.accountId), mergeTabs(A, uR, from.accountId, y.accountId)]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(res.filter((r) => r.status === "rejected")).toHaveLength(1);
    const where = await db.accountLine.findMany({ where: { id: { in: from.lines } }, select: { accountId: true } });
    expect(new Set(where.map((l) => l.accountId)).size).toBe(1);                       // todos en el MISMO destino (nadie quedó repartido)
    expect([x.accountId, y.accountId]).toContain(where[0]!.accountId);
    expect(await moves(A, from.lines)).toHaveLength(3);                                // un registro por cargo, no 6
    expect((await db.account.findFirstOrThrow({ where: { id: from.accountId } })).status).toBe("CLOSED");
  }, 120000);

  it("concurrencia: dos divisiones simultáneas del mismo cargo — gana UNA, la otra no deja cuentas vacías ni registros huérfanos", async () => {
    const t = await tab(A, uA, 3, "MV-6");
    const accountsBefore = await db.account.count({ where: { tenantId: A } });
    const res = await Promise.allSettled([splitTab(A, uA, t.accountId, [t.lines[0]!]), splitTab(A, uR, t.accountId, [t.lines[0]!])]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await moves(A, [t.lines[0]!])).toHaveLength(1);
    expect(await db.account.count({ where: { tenantId: A } })).toBe(accountsBefore + 1);       // solo se creó la cuenta de la división ganadora
  }, 120000);

  it("concurrencia: cobrar la cuenta mientras se divide — nunca se cobra un cargo que se movió ni queda un cargo sin cobrar en una cuenta cerrada", async () => {
    const t = await tab(A, uA, 3, "MV-7");
    const res = await Promise.allSettled([splitTab(A, uR, t.accountId, [t.lines[0]!]), settleTab({ tenantId: A, userId: uA, accountId: t.accountId, idempotencyKey: key(), pay: cash })]);
    const lines = await db.accountLine.findMany({ where: { id: { in: t.lines } }, select: { id: true, accountId: true } });
    for (const l of lines) {
      const acc = await db.account.findFirstOrThrow({ where: { id: l.accountId } });
      const lineInSale = acc.saleId ? await db.sale.findFirst({ where: { id: acc.saleId } }) : null;
      if (acc.status === "CLOSED") expect(lineInSale, `cargo ${l.id} en cuenta cerrada sin venta`).not.toBeNull();   // todo lo cerrado quedó cobrado
    }
    expect(res.some((r) => r.status === "fulfilled")).toBe(true);
  }, 120000);

  // Solo cuando la base ya tiene la 0034 (se detecta sola; tests/hardened-0028-app.test.ts prepara una base así). A nivel de aplicación no se pueden desactivar las claves foráneas (Prisma no
  // conserva el PRAGMA entre sentencias): el caso «claves foráneas desactivadas» se prueba en SQL crudo en tests/migration-0028-triggers.test.ts (60 pruebas, ambas variantes).
  it("con la 0034 aplicada: los flujos siguen funcionando y mover un cargo a una cuenta de OTRO establecimiento o inexistente sigue bloqueado (sin la 0034 este caso no aplica)", async () => {
    const trig = String((await db.$queryRawUnsafe<{ sql: string }[]>(`SELECT sql FROM sqlite_master WHERE name = 'AccountLine_move_logged'`))[0]?.sql ?? "");
    if (!trig.includes('NOT EXISTS (SELECT 1 FROM "Account" a')) return;                   // base todavía con el disparador de la 0028
    const t = await tab(A, uA, 2, "MV-H1"), tb = await tab(B, uB, 1, "MV-H1B");
    await db.accountMove.create({ data: { tenantId: A, lineId: t.lines[0]!, fromAccountId: t.accountId, toAccountId: tb.accountId, kind: "MERGE", userId: uA } });
    await expect(db.accountLine.updateMany({ where: { id: t.lines[0]!, tenantId: A }, data: { accountId: tb.accountId } })).rejects.toThrow();
    await expect(db.accountLine.updateMany({ where: { id: t.lines[0]!, tenantId: A }, data: { accountId: "no-existe" } })).rejects.toThrow();
    expect((await db.accountLine.findFirstOrThrow({ where: { id: t.lines[0]! } })).accountId).toBe(t.accountId);
  }, 120000);

  it("permisos: pos:use y el módulo POS, y el permiso por usuario puede quitarlo; las tres acciones del servidor exigen ambos", () => {
    expect(hasPermission("RECEPTION", "pos:use")).toBe(true);
    expect(ROLE_PERMISSIONS.TEACHER.has("pos:use")).toBe(false);
    expect(hasPermission("RECEPTION", "pos:use", [{ permission: "pos:use", effect: "DENY" }])).toBe(false);
    expect(tenantCan("ADMIN", ["PLAYGROUND"], "pos:use")).toBe(false);                               // sin el módulo POS contratado
    expect(tenantCan("ADMIN", ["PLAYGROUND", "POS"], "pos:use")).toBe(true);
    const src = readFileSync("actions/pos.ts", "utf8");
    for (const fn of ["splitTabAction", "mergeTabsAction", "chargeTabToAction"]) {
      const body = src.slice(src.indexOf(`export async function ${fn}`)).split("\nexport async function ")[0]!;
      expect(body, fn).toContain('requireModule("POS")');
      expect(body, fn).toContain('requirePermission("pos:use")');
      expect(body, fn).toMatch(/tenantId/);                                                           // el establecimiento sale de la sesión, no del formulario
      expect(body, fn).not.toMatch(/form\.get\("tenantId"\)|text\(form, "tenantId"/);
    }
  });
});
