import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { admitWithCapacity } from "@/lib/playground/admission";
import { loadTicket, updateTicketNote } from "@/lib/playground/tickets";
import { saveTicketSettings } from "@/lib/playground/config";
import { getTimeSettings, saveTimeSettings } from "@/lib/playground/settings";
import { checkoutPlayground, openCashSession, quotePlayground } from "@/lib/billing/service";
import { addStandaloneLine, sessionAccounts } from "@/lib/accounts/service";
import { ticketLines } from "@/lib/playground/ticket-pure";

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
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["accountLine", "account", "stockConsumption", "stockMovementDetail", "stockMovement", "salePayment", "saleArea", "saleItem", "sale", "playgroundTicket", "playgroundTicketSettings", "playgroundSettings", "playSessionZone", "playCapacityException", "playgroundSession", "playgroundRate", "product", "cashRegisterSession", "child", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w).catch(() => undefined);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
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
});
