import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { admitWithCapacity } from "@/lib/playground/admission";
import { loadTicket, updateTicketNote } from "@/lib/playground/tickets";
import { saveTicketSettings } from "@/lib/playground/config";
import { getTimeSettings, saveTimeSettings } from "@/lib/playground/settings";
import { checkoutPlayground, openCashSession, quotePlayground } from "@/lib/billing/service";
import { addStandaloneLine, sessionAccounts } from "@/lib/accounts/service";
import { ticketLines } from "@/lib/playground/ticket-pure";
import { advanceOrder, cancelOrder, createOrder, kitchenBoard } from "@/lib/pos/orders";
import { VIRTUAL_PREFIX, addLineToAccount, cashAccountBoard, openAccountBoard } from "@/lib/accounts/board";
import { openStandaloneAccount } from "@/lib/accounts/service";
import { settleStandaloneAccount } from "@/lib/billing/service";
import { orderProducts } from "@/lib/pos/orders";

// V2-16: circuito unificado Ludoteca + Cuentas + Cafetería + Caja (RUN_REMOTE_TESTS=1), base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__circ_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "", rateA = "", rateB = "";
let n = 0;
const mkChild = (t: string) => db.child.create({ data: { tenantId: t, fullName: `niño-${++n}` } });
const admit = async (t = A, childId?: string) => admitWithCapacity({ tenantId: t, userId: t === A ? uA : uB, childId: childId ?? (await mkChild(t)).id, braceletCode: `P${++n}`, zoneId: null, canOverride: false, overrideReason: null, rate: { id: t === A ? rateA : rateB, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } });
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };

run("V2-16: circuito Ludoteca + Cuentas + Caja (base de pruebas)", () => {
  beforeAll(async () => {
    process.env.AUTH_SECRET ??= "s".repeat(48);
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "INVENTORY", "POS"], playgroundCapacity: 50 } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND"], playgroundCapacity: 50 } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Recepción", role: "RECEPTION", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "RECEPTION", tenantId: B, passwordHash: "x" } })).id;
    rateA = (await db.playgroundRate.create({ data: { tenantId: A, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } })).id;
    rateB = (await db.playgroundRate.create({ data: { tenantId: B, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } })).id;
    await openCashSession(A, uA, 5000);
  }, 120000);
  afterAll(async () => {
    // limpieza genérica: todas las tablas con tenantId, en varias pasadas (una sentencia que falla por una clave foránea se reintenta cuando sus dependientes ya se borraron)
    const ids = [A, B];
    const tables = (await db.$queryRawUnsafe<{ name: string }[]>(`SELECT m.name AS name FROM sqlite_master m JOIN pragma_table_info(m.name) p ON p.name = 'tenantId' WHERE m.type = 'table' AND m.name <> 'Tenant'`)).map((r) => r.name);
    let pending = tables;
    for (let pass = 0; pass < 8 && pending.length; pass++) {
      const failed: string[] = [];
      for (const t of pending) { try { await db.$executeRawUnsafe(`DELETE FROM "${t}" WHERE "tenantId" IN (${ids.map(() => "?").join(",")})`, ...ids); } catch { failed.push(t); } }
      pending = failed;
    }
    await db.tenant.deleteMany({ where: { id: { in: ids } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("al registrar el ingreso se abre SOLA la cuenta de consumo del niño: una sola por sesión, con su nombre, sin cargos y lista para cargar", async () => {
    const child = await mkChild(A);
    const r = await admit(A, child.id);
    expect(r.ok).toBe(true); if (!r.ok) return;
    const acc = await db.account.findMany({ where: { tenantId: A, sessionId: r.sessionId } });
    expect(acc).toHaveLength(1);
    expect(acc[0]).toMatchObject({ kind: "SESSION", status: "OPEN", childId: child.id, label: child.fullName, openedById: uA });
    expect(await db.accountLine.count({ where: { tenantId: A, accountId: acc[0]!.id } })).toBe(0);
    // la vista en vivo la encuentra sin crear otra
    const live = await sessionAccounts(A, [r.sessionId]);
    expect(live.get(r.sessionId)?.id).toBe(acc[0]!.id);
    // el primer cargo usa ESA cuenta (no abre una segunda)
    const p = await db.product.create({ data: { tenantId: A, name: `galleta-${n}`, stock: 10, priceCents: 250 } });
    const { addConsumption } = await import("@/lib/billing/service");
    await addConsumption({ tenantId: A, userId: uA, sessionId: r.sessionId, productId: p.id, quantity: 2 });
    expect(await db.account.count({ where: { tenantId: A, sessionId: r.sessionId } })).toBe(1);
    expect(await db.accountLine.count({ where: { tenantId: A, accountId: acc[0]!.id, voidedAt: null } })).toBe(1);
  }, 120000);

  it("ingresos simultáneos: cada niño tiene su cuenta, y repetir la apertura (reintento) no duplica", async () => {
    const kids = await Promise.all(Array.from({ length: 5 }, () => mkChild(A)));
    const rs = await Promise.all(kids.map((k) => admit(A, k.id)));
    expect(rs.every((r) => r.ok)).toBe(true);
    for (const r of rs) if (r.ok) expect(await db.account.count({ where: { tenantId: A, sessionId: r.sessionId } })).toBe(1);
    const { sessionAccountTx } = await import("@/lib/accounts/tx");
    const { transact } = await import("@/lib/billing/service");
    const first = rs.find((r) => r.ok);
    if (first?.ok) { await Promise.all([transact((tx) => sessionAccountTx(tx, A, uA, first.sessionId)), transact((tx) => sessionAccountTx(tx, A, uA, first.sessionId))]); expect(await db.account.count({ where: { tenantId: A, sessionId: first.sessionId } })).toBe(1); }
  }, 120000);

  it("la salida de un niño sin consumos funciona con su cuenta vacía, y la cierra: no queda abierta", async () => {
    await saveTimeSettings(A, uA, { warningMinutes: 5, graceMinutes: 5 }, true);
    const r = await admit(A);
    if (!r.ok) throw new Error("ingreso");
    const q = await quotePlayground(A, r.sessionId);
    expect(q.totalCents).toBe(2000);
    const out = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: r.sessionId, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } });
    expect(out.totalCents).toBe(2000);
    const acc = await db.account.findFirstOrThrow({ where: { tenantId: A, sessionId: r.sessionId } });
    expect(acc.status).toBe("CLOSED");
  }, 120000);

  it("otro establecimiento no ve ni toca esa cuenta; el ingreso de B abre la suya", async () => {
    const r = await admit(B);
    if (!r.ok) throw new Error("ingreso B");
    expect(await db.account.count({ where: { tenantId: A, sessionId: r.sessionId } })).toBe(0);
    expect(await db.account.count({ where: { tenantId: B, sessionId: r.sessionId } })).toBe(1);
    await expect(addStandaloneLine({ tenantId: A, userId: uA, accountId: (await db.account.findFirstOrThrow({ where: { tenantId: B, sessionId: r.sessionId } })).id, input: { kind: "EXTRA", description: "intento ajeno", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow();
  }, 120000);

  it("tolerancia por defecto de 5 min y ticket: muestra tolerancia y salida; la nota por ticket se edita, se audita por la acción y vuelve a la de la configuración", async () => {
    const t2 = await db.tenant.create({ data: { name: `${tag}-C`, businessType: "t", planId, modules: ["PLAYGROUND"], playgroundCapacity: 5 } });
    try {
      expect(await getTimeSettings(t2.id)).toMatchObject({ graceMinutes: 5, configured: false });   // sin configurar: 5 min de tolerancia
      await saveTimeSettings(t2.id, uA, { warningMinutes: 5, graceMinutes: 8 }, true);
      expect((await getTimeSettings(t2.id)).graceMinutes).toBe(8);                                     // el administrador la cambia
      await saveTimeSettings(t2.id, uA, { warningMinutes: 5, graceMinutes: 0 }, true);
      expect((await getTimeSettings(t2.id)).graceMinutes).toBe(0);                                     // y puede quitarla
    } finally { await db.playgroundSettings.deleteMany({ where: { tenantId: t2.id } }); await db.tenant.deleteMany({ where: { id: t2.id } }); }
    await saveTicketSettings(A, uA, { paperMm: 80, autoOpen: false, showTerms: true, showQr: true, footerMessage: "Gracias por visitarnos" });
    const r = await admit(A);
    if (!r.ok) throw new Error("ingreso");
    let t = (await loadTicket(A, r.sessionId))!;
    expect(t.view.footerMessage).toBe("Gracias por visitarnos");
    expect(t.noteIsCustom).toBe(false);
    expect(t.view.terms.graceMinutes).toBe(5);
    const txt = ticketLines(t.view, 42).map((l) => l.text).join("\n");
    expect(txt).toContain("5 min sin costo"); expect(txt).toMatch(/Salida:/);
    // nota propia
    expect(await updateTicketNote(A, r.sessionId, "  Mesa 4: pidió sin cebolla  ")).toEqual({ ok: true, note: "Mesa 4: pidió sin cebolla" });
    t = (await loadTicket(A, r.sessionId))!;
    expect(t.view.footerMessage).toBe("Mesa 4: pidió sin cebolla"); expect(t.noteIsCustom).toBe(true);
    expect(t.view.terms.conditions.length).toBeGreaterThan(0);                                          // lo congelado sigue igual
    // la nota por defecto cambia la de los demás, no la de este ticket
    await saveTicketSettings(A, uA, { paperMm: 80, autoOpen: false, showTerms: true, showQr: true, footerMessage: "Nuevo mensaje general" });
    expect((await loadTicket(A, r.sessionId))!.view.footerMessage).toBe("Mesa 4: pidió sin cebolla");
    const other = await admit(A); if (!other.ok) throw new Error("ingreso");
    expect((await loadTicket(A, other.sessionId))!.view.footerMessage).toBe("Nuevo mensaje general");
    // vacía = vuelve a la de la configuración
    expect(await updateTicketNote(A, r.sessionId, "   ")).toEqual({ ok: true, note: null });
    t = (await loadTicket(A, r.sessionId))!;
    expect(t.view.footerMessage).toBe("Nuevo mensaje general"); expect(t.noteIsCustom).toBe(false);
    expect(await updateTicketNote(A, r.sessionId, "x".repeat(241))).toMatchObject({ ok: false });
    // otro establecimiento no puede editar el ticket
    expect(await updateTicketNote(B, r.sessionId, "intruso")).toMatchObject({ ok: false });
    expect((await loadTicket(A, r.sessionId))!.view.footerMessage).toBe("Nuevo mensaje general");
    // el ticket sigue inmutable (lo exige la base) y la nota deja de editarse cuando el niño sale
    await expect(db.$executeRaw`UPDATE "PlaygroundTicket" SET "terms" = '{}' WHERE "tenantId" = ${A} AND "sessionId" = ${r.sessionId}`).rejects.toThrow(/no se edita/);
    await db.playgroundSession.updateMany({ where: { id: r.sessionId }, data: { status: "CLOSED", checkOutAt: new Date(), amountCents: 0, checkedOutById: uA } });
    expect(await updateTicketNote(A, r.sessionId, "tarde")).toMatchObject({ ok: false, error: expect.stringContaining("ya salió") });
  }, 120000);

  // ---------- Cafetería: «Cargar a cuenta» ----------
  const mkOrder = (tenant: string, productId: string, qty = 2, extra: Record<string, unknown> = {}) => ({ tenantId: tenant, userId: tenant === A ? uA : uB, items: [{ productId, quantity: qty }], idempotencyKey: `k-${tag}-${++n}-${Math.random().toString(36).slice(2)}`, service: { kind: "COUNTER" as const }, ...extra });
  const stock = async (id: string) => (await db.product.findFirstOrThrow({ where: { id } })).stock;

  it("Cargar a cuenta: la comanda va a cocina y queda en la cuenta del niño, en UNA transacción, sin venta y sin descontar dos veces", async () => {
    const child = await mkChild(A), r = await admit(A, child.id);
    if (!r.ok) throw new Error("ingreso");
    const p = await db.product.create({ data: { tenantId: A, name: `jugo-${n}`, stock: 10, priceCents: 300 } });
    const sales0 = await db.sale.count({ where: { tenantId: A } });
    const o = await createOrder(mkOrder(A, p.id, 2, { chargeTo: { type: "SESSION", id: r.sessionId } }));
    expect(o.duplicate).toBe(false); expect(o.chargedTo).toBe(child.fullName);
    expect(await stock(p.id)).toBe(8);                                                                       // descontado UNA vez
    const acc = await db.account.findFirstOrThrow({ where: { tenantId: A, sessionId: r.sessionId } });
    const lines = await db.accountLine.findMany({ where: { tenantId: A, accountId: acc.id, voidedAt: null } });
    expect(lines).toHaveLength(1); expect(lines[0]).toMatchObject({ quantity: 2, totalCents: 600 });
    const tab = await db.tabInfo.findFirstOrThrow({ where: { tenantId: A, accountId: (await db.posOrder.findFirstOrThrow({ where: { id: o.orderId } })).accountId } });
    expect((await db.account.findFirstOrThrow({ where: { id: tab.accountId } })).status).toBe("CLOSED");       // la cuenta de pedido se cierra sola
    expect(tab.customerName).toBe(`→ ${child.fullName}`);
    expect(await db.sale.count({ where: { tenantId: A } })).toBe(sales0);                                      // no hay venta: no se cobra dos veces
    // cocina: la comanda aparece, con su origen
    const card = (await kitchenBoard(A)).find((c) => c.id === o.orderId);
    expect(card).toBeTruthy(); expect(card!.place).toContain(`→ ${child.fullName}`); expect(["RECEIVED", "CONFIRMED"]).toContain(card!.status);
    // el mismo envío repetido no duplica nada
    const again = await createOrder({ ...mkOrder(A, p.id, 2, { chargeTo: { type: "SESSION", id: r.sessionId } }), idempotencyKey: (await db.posOrder.findFirstOrThrow({ where: { id: o.orderId } })).idempotencyKey! });
    expect(again.duplicate).toBe(true); expect(await stock(p.id)).toBe(8);
    // con el pedido todavía en cocina NO se puede cobrar la salida; entregado, el niño paga tarifa + consumo de la comanda en una sola venta
    await expect(checkoutPlayground({ tenantId: A, userId: uA, sessionId: r.sessionId, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } })).rejects.toThrow(/sin entregar/);
    for (const e of ["CONFIRMED", "PREPARING", "READY"] as const) await advanceOrder({ tenantId: A, userId: uA, orderId: o.orderId, expect: e });   // → entregada
    await openCashSession(A, uA, 0).catch(() => undefined);
    const out = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: r.sessionId, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } });
    expect(out.totalCents).toBe(2000 + 600);
  }, 180000);

  it("cancelar la comanda cargada devuelve el stock y deja la cuenta sin ese cargo", async () => {
    const r = await admit(A); if (!r.ok) throw new Error("ingreso");
    const p = await db.product.create({ data: { tenantId: A, name: `queque-${n}`, stock: 5, priceCents: 400 } });
    const o = await createOrder(mkOrder(A, p.id, 3, { chargeTo: { type: "SESSION", id: r.sessionId } }));
    expect(await stock(p.id)).toBe(2);
    await cancelOrder({ tenantId: A, userId: uA, orderId: o.orderId, reason: "Se equivocaron de pedido", canAuthorize: false });
    expect(await stock(p.id)).toBe(5);
    const acc = await db.account.findFirstOrThrow({ where: { tenantId: A, sessionId: r.sessionId } });
    expect(await db.accountLine.count({ where: { tenantId: A, accountId: acc.id, voidedAt: null } })).toBe(0);
  }, 180000);

  it("si el destino no sirve (otro establecimiento, módulo no contratado, niño que ya salió, mesa) NO queda nada a medias: ni comanda, ni stock descontado", async () => {
    const p = await db.product.create({ data: { tenantId: A, name: `galleta-x-${n}`, stock: 9, priceCents: 200 } });
    const ajena = await admit(B); if (!ajena.ok) throw new Error("ingreso B");
    const before = await db.posOrder.count({ where: { tenantId: A } });
    await expect(createOrder(mkOrder(A, p.id, 1, { chargeTo: { type: "SESSION", id: ajena.sessionId } }))).rejects.toThrow(/Sesión abierta no encontrada/);
    await expect(createOrder(mkOrder(A, p.id, 1, { chargeTo: { type: "EVENT", id: "no-existe" } }))).rejects.toThrow(/reservas y eventos no está contratado/);
    const cerrada = await admit(A); if (!cerrada.ok) throw new Error("ingreso");
    await db.playgroundSession.updateMany({ where: { id: cerrada.sessionId }, data: { status: "CLOSED", checkOutAt: new Date(), amountCents: 0, checkedOutById: uA } });
    await expect(createOrder(mkOrder(A, p.id, 1, { chargeTo: { type: "SESSION", id: cerrada.sessionId } }))).rejects.toThrow(/Sesión abierta no encontrada/);
    await expect(createOrder(mkOrder(A, p.id, 1, { chargeTo: { type: "SESSION", id: cerrada.sessionId }, service: { kind: "TABLE", tableId: "x" } }))).rejects.toThrow(/solo aplica a pedidos para llevar o de mostrador/);
    expect(await db.posOrder.count({ where: { tenantId: A } })).toBe(before);
    expect(await stock(p.id)).toBe(9);
  }, 180000);

  it("las categorías llegan ordenadas como las definió el administrador (sortOrder) y las inactivas no estorban", async () => {
    const t = await db.tenant.create({ data: { name: `${tag}-cat`, businessType: "t", planId, modules: ["INVENTORY", "POS"] } });
    try {
      const mkCat = (name: string, sortOrder: number) => db.productCategory.create({ data: { tenantId: t.id, name, sortOrder } });
      const [pasteles, helados, bebidas] = [await mkCat("Pasteles", 2), await mkCat("Helados", 1), await mkCat("Bebidas", 3)];
      for (const [name, cat] of [["Torta", pasteles], ["Cono", helados], ["Chicha", bebidas]] as const) {
        const prod = await db.product.create({ data: { tenantId: t.id, name, stock: 5, priceCents: 500 } });
        await db.productDetail.create({ data: { tenantId: t.id, productId: prod.id, categoryId: cat.id } });
      }
      const rows = await orderProducts(t.id);
      const order = [...new Map(rows.map((r) => [r.category, r.categorySort])).entries()].sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0)).map(([c]) => c);
      expect(order).toEqual(["Helados", "Pasteles", "Bebidas"]);
    } finally { for (const m of ["productDetail", "product", "productCategory"] as const) await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { tenantId: t.id } }); await db.tenant.deleteMany({ where: { id: t.id } }); }
  }, 120000);

  // ---------- Tablero de cuentas, Caja y bloqueos ----------
  it("el tablero junta TODAS las cuentas abiertas (niño, apoderado, grupo, evento) con niño, apoderado, ingreso, salida prevista y total; las de mesa no entran", async () => {
    const child = await mkChild(A);
    const g = await db.guardian.create({ data: { tenantId: A, fullName: "Rosa Quispe", dni: "40111999" } });
    await db.childGuardian.create({ data: { tenantId: A, childId: child.id, guardianId: g.id, canPickup: true } });
    const r = await admit(A, child.id); if (!r.ok) throw new Error("ingreso");
    const coke = await db.product.create({ data: { tenantId: A, name: `gaseosa-${n}`, stock: 20, priceCents: 350 } });
    const acc = await db.account.findFirstOrThrow({ where: { tenantId: A, sessionId: r.sessionId } });
    expect((await addLineToAccount({ tenantId: A, userId: uA, accountId: acc.id, input: { kind: "PRODUCT", productId: coke.id, quantity: 2 } })).kind).toBe("SESSION");
    const guardianAcc = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GUARDIAN", label: "Familia Quispe", guardianId: g.id });
    await addLineToAccount({ tenantId: A, userId: uA, accountId: guardianAcc, input: { kind: "EXTRA", description: "Alquiler de mesa", unitPriceCents: 1500, quantity: 1 } });
    const groupAcc = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GROUP", label: "Cumple de Ana" });
    const res = await db.reservation.create({ data: { tenantId: A, serviceType: "CUMPLEANOS", contactName: "Lucía Paredes", date: "2026-12-28", startTime: "15:00", endTime: "17:00", attendees: 12, status: "CONFIRMED", totalAmountCents: 30000, createdById: uA } });
    const { transact } = await import("@/lib/billing/service"); const { eventAccountTx } = await import("@/lib/accounts/tx");
    const ev = await transact((tx) => eventAccountTx(tx, A, uA, res.id));
    await addLineToAccount({ tenantId: A, userId: uA, accountId: ev.id, input: { kind: "EXTRA", description: "Torta extra", unitPriceCents: 4000, quantity: 1 } });
    // una cuenta de mesa/pedido NO aparece
    const tabOrder = await createOrder(mkOrder(A, coke.id, 1));
    const board = await openAccountBoard(A);
    const find = (id: string) => board.find((c) => c.id === id)!;
    expect(find(acc.id)).toMatchObject({ origin: "SESSION", title: child.fullName, guardianName: "Rosa Quispe", totalCents: 700, lineCount: 1, sessionId: r.sessionId });
    const s = await db.playgroundSession.findFirstOrThrow({ where: { id: r.sessionId } });
    expect(find(acc.id).checkInAt?.getTime()).toBe(s.checkInAt.getTime()); expect(find(acc.id).plannedOutAt?.getTime()).toBe(s.checkInAt.getTime() + 60 * 60_000);
    expect(find(guardianAcc)).toMatchObject({ origin: "GUARDIAN", guardianName: "Rosa Quispe", totalCents: 1500 });
    expect(find(groupAcc)).toMatchObject({ origin: "GROUP", totalCents: 0, lineCount: 0 });
    expect(find(ev.id)).toMatchObject({ origin: "EVENT", guardianName: "Lucía Paredes", totalCents: 4000, eventWhen: "2026-12-28 15:00–17:00" });
    expect(board.some((c) => c.id === tabOrder.accountId)).toBe(false);
    // no se puede cargar por esta vía a una cuenta de pedido ni a la de otro establecimiento
    await expect(addLineToAccount({ tenantId: A, userId: uA, accountId: tabOrder.accountId, input: { kind: "EXTRA", description: "intruso", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/Cuenta no encontrada|mesa o pedido/);
    await expect(addLineToAccount({ tenantId: B, userId: uB, accountId: acc.id, input: { kind: "EXTRA", description: "ajeno", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/Cuenta no encontrada/);
    // una cuenta cerrada no admite cargos
    await db.account.updateMany({ where: { id: groupAcc }, data: { status: "CLOSED", closedAt: new Date(), closedById: uA } });
    await expect(addLineToAccount({ tenantId: A, userId: uA, accountId: groupAcc, input: { kind: "EXTRA", description: "tarde", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/cerrada/);
  }, 180000);

  it("Caja: la estadía y los consumos se ven por separado y suman el total; los pedidos sin entregar bloquean el cobro y la salida hasta entregarlos", async () => {
    await saveTimeSettings(A, uA, { warningMinutes: 5, graceMinutes: 5 }, true);
    const child = await mkChild(A), r = await admit(A, child.id); if (!r.ok) throw new Error("ingreso");
    await db.playgroundSession.update({ where: { id: r.sessionId }, data: { checkInAt: new Date(Date.now() - 74.5 * 60_000) } });   // 14,5 min pasados de 60 (se cobra cada minuto iniciado: 15); 5 de tolerancia → 10 cobrables
    const p = await db.product.create({ data: { tenantId: A, name: `waffle-${n}`, stock: 10, priceCents: 900 } });
    const o = await createOrder(mkOrder(A, p.id, 1, { chargeTo: { type: "SESSION", id: r.sessionId } }));
    const acc = await db.account.findFirstOrThrow({ where: { tenantId: A, sessionId: r.sessionId } });
    const card = (await cashAccountBoard(A, { events: true })).find((c) => c.id === acc.id)!;
    expect(card).toMatchObject({ stayCents: 2000 + 10 * 50, consumptionCents: 900, pendingOrders: [o.number] });
    expect((card.stayCents ?? 0) + card.consumptionCents).toBe((await quotePlayground(A, r.sessionId)).totalCents);
    // el pedido sigue en cocina: no se cobra la salida
    await expect(checkoutPlayground({ tenantId: A, userId: uA, sessionId: r.sessionId, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } })).rejects.toThrow(/sin entregar.*Cocina/);
    expect((await db.playgroundSession.findFirstOrThrow({ where: { id: r.sessionId } })).status).toBe("OPEN");      // nada cambió: la sesión sigue abierta y la cuenta también
    expect((await db.account.findFirstOrThrow({ where: { id: acc.id } })).status).toBe("OPEN");
    // se entrega: recibida/confirmada → en preparación → lista → entregada
    for (const e of ["CONFIRMED", "PREPARING"] as const) await advanceOrder({ tenantId: A, userId: uA, orderId: o.orderId, expect: e });          // en preparación → lista
    await expect(checkoutPlayground({ tenantId: A, userId: uA, sessionId: r.sessionId, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } })).rejects.toThrow(/sin entregar/);   // «lista» todavía no es «entregada»
    await advanceOrder({ tenantId: A, userId: uA, orderId: o.orderId, expect: "READY" });                                                       // entregada
    expect((await cashAccountBoard(A, { events: true })).find((c) => c.id === acc.id)!.pendingOrders).toEqual([]);
    const out = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: r.sessionId, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } });
    expect(out.totalCents).toBe(2000 + 10 * 50 + 900);
    expect((await db.account.findFirstOrThrow({ where: { id: acc.id } })).status).toBe("CLOSED");
    // y no se puede cobrar dos veces
    await expect(checkoutPlayground({ tenantId: A, userId: uA, sessionId: r.sessionId, pay: cash, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } })).rejects.toThrow();
    expect(await db.sale.count({ where: { tenantId: A, playgroundSessionId: r.sessionId } })).toBe(1);
  }, 240000);

  it("cuenta de apoderado o grupo: con un pedido sin entregar no se cobra; sin él, se cobra una sola vez; «cobrar ahora» (cuenta de pedido) NO se bloquea", async () => {
    const acc = await openStandaloneAccount({ tenantId: A, userId: uA, kind: "GROUP", label: "Grupo Verde" });
    const p = await db.product.create({ data: { tenantId: A, name: `pizza-${n}`, stock: 10, priceCents: 1500 } });
    await addLineToAccount({ tenantId: A, userId: uA, accountId: acc, input: { kind: "PRODUCT", productId: p.id, quantity: 1 } });
    // simula un pedido de cocina que cargó a esa cuenta
    const order = await db.posOrder.create({ data: { tenantId: A, number: 9000 + n, accountId: acc, source: "POS", status: "PREPARING", idempotencyKey: `x-${tag}-${n}`, createdById: uA } as never });
    const line = await db.accountLine.findFirstOrThrow({ where: { tenantId: A, accountId: acc, voidedAt: null } });
    await db.posOrderItem.create({ data: { tenantId: A, orderId: order.id, productId: p.id, description: "pizza", quantity: 1, unitPriceCents: 1500, accountLineId: line.id } as never });
    await expect(settleStandaloneAccount({ tenantId: A, userId: uA, accountId: acc, pay: cash, idempotencyKey: `s-${tag}-${n}-1` })).rejects.toThrow(/sin entregar/);
    await db.posOrder.updateMany({ where: { id: order.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
    const paid = await settleStandaloneAccount({ tenantId: A, userId: uA, accountId: acc, pay: cash, idempotencyKey: `s-${tag}-${n}-2` });
    expect(paid.totalCents).toBe(1500);
    await expect(settleStandaloneAccount({ tenantId: A, userId: uA, accountId: acc, pay: cash, idempotencyKey: `s-${tag}-${n}-3` })).rejects.toThrow(/no encontrada o ya cerrada/);
    // «Cobrar ahora»: una cuenta de pedido se cobra aunque su comanda no esté entregada (el cliente de paso paga antes de recibir)
    const t = await createOrder(mkOrder(A, p.id, 1));
    const { settleTab } = await import("@/lib/pos/tabs");
    const sold = await settleTab({ tenantId: A, userId: uA, accountId: t.accountId, pay: cash, idempotencyKey: `s-${tag}-${n}-4` });
    expect(sold.totalCents).toBe(1500);
  }, 240000);

  it("un niño que ya estaba dentro (sin cuenta todavía) aparece en el tablero y su cuenta se crea al primer cargo, una sola vez", async () => {
    const child = await mkChild(A);
    const sess = await db.playgroundSession.create({ data: { tenantId: A, childId: child.id, rateId: rateA, braceletCode: `L${++n}`, contractedMinutes: 60, basePriceCents: 2000, extraMinuteCents: 50, checkedInById: uA } });
    expect(await db.account.count({ where: { tenantId: A, sessionId: sess.id } })).toBe(0);
    const card = (await openAccountBoard(A)).find((c) => c.sessionId === sess.id)!;
    expect(card).toMatchObject({ id: `${VIRTUAL_PREFIX}${sess.id}`, origin: "SESSION", title: child.fullName, totalCents: 0, lineCount: 0 });
    const p = await db.product.create({ data: { tenantId: A, name: `chocolate-${n}`, stock: 5, priceCents: 300 } });
    const r = await Promise.allSettled([addLineToAccount({ tenantId: A, userId: uA, accountId: card.id, input: { kind: "PRODUCT", productId: p.id, quantity: 1 } }), addLineToAccount({ tenantId: A, userId: uA, accountId: card.id, input: { kind: "PRODUCT", productId: p.id, quantity: 1 } })]);
    expect(r.every((x) => x.status === "fulfilled")).toBe(true);
    expect(await db.account.count({ where: { tenantId: A, sessionId: sess.id } })).toBe(1);          // dos cargos simultáneos, una sola cuenta
    const real = (await openAccountBoard(A)).find((c) => c.sessionId === sess.id)!;
    expect(real.id).not.toContain(VIRTUAL_PREFIX); expect(real).toMatchObject({ totalCents: 600, lineCount: 2 });
    // la sesión de OTRO establecimiento no se puede cargar por esta vía
    const other = await admit(B); if (!other.ok) throw new Error("ingreso B");
    await expect(addLineToAccount({ tenantId: A, userId: uA, accountId: `${VIRTUAL_PREFIX}${other.sessionId}`, input: { kind: "EXTRA", description: "ajeno", unitPriceCents: 100, quantity: 1 } })).rejects.toThrow(/Sesión abierta no encontrada/);
  }, 180000);
});
