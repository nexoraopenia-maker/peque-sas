import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbRejection } from "./support/db-errors";
import { db } from "@/lib/db";
import { admitWithCapacity, type AdmissionInput } from "@/lib/playground/admission";
import { saveCapacitySettings, saveOverageRule, saveTicketSettings, getCapacityConfig } from "@/lib/playground/config";
import { ensureTicket, loadTicket, recordPrint, sendTicketWhatsApp, ticketNumbers, ticketPdf } from "@/lib/playground/tickets";
import { getOccupancy } from "@/lib/playground/occupancy";
import { saveTimeSettings } from "@/lib/playground/settings";
import { checkoutPlayground, openCashSession, quotePlayground } from "@/lib/billing/service";
import { getDashboard } from "@/lib/dashboard/service";
import { configSchema, saveConfig, type Fetch } from "@/lib/whatsapp/service";
import { ticketCode } from "@/lib/playground/ticket-pure";

// V2-1: capacidad por zona/horario/edad con excepciones auditadas, tickets, reglas de tiempo adicional y ocupación (RUN_REMOTE_TESTS=1).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__v2_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "";
const rate = { id: "", name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 };
let n = 0;
const mkChild = (t: string, birth?: string) => db.child.create({ data: { tenantId: t, fullName: `niño-${++n}`, birthDate: birth ? new Date(`${birth}T00:00:00Z`) : null } });
async function admit(over: Partial<AdmissionInput> & { child?: string; tenantId?: string } = {}) {
  const t = over.tenantId ?? A;
  const child = over.child ?? (await mkChild(t)).id;
  return admitWithCapacity({ tenantId: t, userId: t === A ? uA : uB, childId: child, braceletCode: `P${++n}`, zoneId: null, canOverride: false, overrideReason: null, rate, ...over });
}
const closeAll = (t: string) => db.playgroundSession.updateMany({ where: { tenantId: t, status: "OPEN" }, data: { status: "CLOSED", checkOutAt: new Date(), amountCents: 0, checkedOutById: t === A ? uA : uB } });
const setCap = (t: string, cap: number) => db.tenant.update({ where: { id: t }, data: { playgroundCapacity: cap } });
const reset = async (t: string) => {
  await closeAll(t);
  await db.playCapacityRule.deleteMany({ where: { tenantId: t } });
  await saveCapacitySettings(t, t === A ? uA : uB, { mode: "STRICT", ageMode: "WARN", alertPercent: 90 }, null);
};

run("V2-1: ludoteca inteligente (base de pruebas)", () => {
  beforeAll(async () => {
    process.env.AUTH_SECRET ??= "s".repeat(48);
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "RESERVATIONS", "WHATSAPP"], playgroundCapacity: 10 } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND"], playgroundCapacity: 10 } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Recepción", role: "RECEPTION", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "RECEPTION", tenantId: B, passwordHash: "x" } })).id;
    rate.id = (await db.playgroundRate.create({ data: { tenantId: A, name: rate.name, minutes: 60, priceCents: 2000, extraMinuteCents: 50 } })).id;
    await db.playgroundRate.create({ data: { tenantId: B, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } });
    await openCashSession(A, uA, 5000);
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["playCapacityException", "playSessionZone", "playgroundTicket", "playCapacityRule", "playZone", "playCapacitySettings", "playgroundTicketSettings", "playgroundOverageRule", "playgroundSettings", "whatsAppMessage", "whatsAppConversation", "whatsAppConfig", "accountLine", "account", "pickupEvent", "saleRefund", "cashMovement", "salePayment", "saleArea", "saleItem", "sale", "prepaidLedger", "playgroundConsumption", "playgroundSession", "playgroundRate", "reservation", "cashRegisterSession", "childGuardian", "guardian", "child", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("aforo general: ingresos simultáneos nunca superan la capacidad, y al salir un niño se libera su espacio", async () => {
    await reset(A); await setCap(A, 3);
    const kids = await Promise.all(Array.from({ length: 8 }, () => mkChild(A)));
    const rs = await Promise.all(kids.map((k) => admit({ child: k.id })));
    expect(rs.filter((r) => r.ok)).toHaveLength(3);
    expect(await db.playgroundSession.count({ where: { tenantId: A, status: "OPEN" } })).toBe(3);
    const blocked = rs.find((r) => !r.ok)!;
    expect(blocked).toMatchObject({ ok: false, code: "BLOCKED", canOverride: false });
    expect(blocked.ok ? "" : blocked.message).toContain("Aforo general completo");
    const one = rs.find((r) => r.ok)!;
    if (one.ok) await db.playgroundSession.update({ where: { id: one.sessionId }, data: { status: "CLOSED", checkOutAt: new Date(), amountCents: 0, checkedOutById: uA } });
    expect((await admit()).ok).toBe(true);                                       // se liberó un espacio
  }, 120000);

  it("zonas: cada zona tiene su propia capacidad además del aforo general, y la sesión queda asignada", async () => {
    await reset(A); await setCap(A, 10);
    const z1 = await db.playZone.create({ data: { tenantId: A, name: `Bebés-${tag}`, capacity: 2 } });
    const z2 = await db.playZone.create({ data: { tenantId: A, name: `Trampolín-${tag}`, capacity: 5, kind: "ACTIVITY" } });
    const a = await admit({ zoneId: z1.id }), b = await admit({ zoneId: z1.id }), c = await admit({ zoneId: z1.id });
    expect([a.ok, b.ok, c.ok]).toEqual([true, true, false]);
    expect(c.ok ? "" : c.message).toContain(`Zona «Bebés-${tag}» completa (2 de 2)`);
    expect((await admit({ zoneId: z2.id })).ok).toBe(true);                       // otra zona sigue con espacio
    expect((await admit()).ok).toBe(true);                                         // sin zona: solo el aforo general
    expect(await db.playSessionZone.count({ where: { tenantId: A, zoneId: z1.id } })).toBe(2);
    expect(c.ok ? 0 : await db.playgroundSession.count({ where: { tenantId: A, status: "OPEN" } })).toBe(4);   // el rechazado no dejó una sesión a medias
    // concurrencia sobre una zona de 2 con 6 intentos: exactamente 2
    const z3 = await db.playZone.create({ data: { tenantId: A, name: `Mesa-${tag}`, capacity: 2 } });
    const kids = await Promise.all(Array.from({ length: 6 }, () => mkChild(A)));
    const rs = await Promise.all(kids.map((k) => admit({ child: k.id, zoneId: z3.id })));
    expect(rs.filter((r) => r.ok)).toHaveLength(2);
    expect(await db.playSessionZone.count({ where: { tenantId: A, zoneId: z3.id } })).toBe(2);
    // una zona de OTRO establecimiento no se puede usar
    const zB = await db.playZone.create({ data: { tenantId: B, name: `ZB-${tag}`, capacity: 5 } });
    expect(await admit({ zoneId: zB.id })).toMatchObject({ ok: false, code: "BAD_ZONE" });
    // una zona desactivada tampoco
    await db.playZone.update({ where: { id: z2.id }, data: { isActive: false } });
    expect(await admit({ zoneId: z2.id })).toMatchObject({ ok: false, code: "BAD_ZONE" });
  }, 120000);

  it("excepción autorizada: solo con permiso, con motivo, y queda registrada con quién, por qué y la ocupación", async () => {
    await reset(A); await setCap(A, 1);
    expect((await admit()).ok).toBe(true);
    expect(await admit()).toMatchObject({ ok: false, code: "BLOCKED", canOverride: false });                                  // recepción no puede autorizar
    expect(await admit({ canOverride: true })).toMatchObject({ ok: false, code: "BLOCKED", canOverride: true });                // puede, pero falta pedirlo
    expect(await admit({ canOverride: true, overrideReason: "no" })).toMatchObject({ ok: false, code: "BAD_REASON" });          // motivo demasiado corto
    expect(await admit({ canOverride: false, overrideReason: "Hermano del cumpleañero" })).toMatchObject({ ok: false, code: "BLOCKED" });   // sin permiso, el motivo no basta
    const r = await admit({ canOverride: true, overrideReason: "Hermano del cumpleañero" });
    expect(r.ok).toBe(true);
    expect(await db.playgroundSession.count({ where: { tenantId: A, status: "OPEN" } })).toBe(2);
    const ex = await db.playCapacityException.findMany({ where: { tenantId: A } });
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ kind: "GENERAL_FULL", reason: "Hermano del cumpleañero", occupancy: 1, capacity: 1, authorizedById: uA });
    expect(ex[0]!.sessionId).toBe(r.ok ? r.sessionId : "");
    await expectDbRejection(db.$executeRaw`UPDATE "PlayCapacityException" SET "reason" = 'cambiada a posteriori' WHERE "tenantId" = ${A}`, /no se edita/);
  }, 120000);

  it("modo «solo advertir»: permite el ingreso, avisa y deja constancia sin pedir motivo", async () => {
    await reset(A); await setCap(A, 1);
    await saveCapacitySettings(A, uA, { mode: "WARN", ageMode: "WARN", alertPercent: 90 }, null);
    expect((await admit()).ok).toBe(true);
    const r = await admit();
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.warnings[0]).toContain("Aforo general completo"); expect(r.exceptions).toHaveLength(1); }
    const ex = await db.playCapacityException.findMany({ where: { tenantId: A }, orderBy: { createdAt: "desc" }, take: 1 });
    expect(ex[0]!.reason).toContain("modo de aviso");
  }, 120000);

  it("capacidad por horario: la regla vigente reduce el aforo y al desactivarla vuelve la base", async () => {
    await reset(A); await setCap(A, 10);
    const rule = await db.playCapacityRule.create({ data: { tenantId: A, label: "Todo el día", weekdayMask: 127, startMinute: 0, endMinute: 1440, capacity: 1 } });
    expect((await admit()).ok).toBe(true);
    expect((await admit()).ok).toBe(false);
    expect((await getOccupancy(A)).general).toMatchObject({ capacity: 1, baseCapacity: 10, level: "FULL" });
    await db.playCapacityRule.update({ where: { id: rule.id }, data: { isActive: false } });
    expect((await admit()).ok).toBe(true);
    expect((await getOccupancy(A)).general).toMatchObject({ capacity: 10, present: 2 });
  }, 120000);

  it("edad por zona (estricta: impide; avisar: permite con aviso) y horario de atención", async () => {
    await reset(A); await setCap(A, 20);
    const zone = await db.playZone.create({ data: { tenantId: A, name: `Peques-${tag}`, capacity: 10, minAgeMonths: 12, maxAgeMonths: 48 } });
    const baby = await mkChild(A, new Date(Date.now() - 4 * 30.5 * 86400000).toISOString().slice(0, 10));    // ~4 meses
    const ok4 = await mkChild(A, new Date(Date.now() - 30 * 30.5 * 86400000).toISOString().slice(0, 10));    // ~30 meses
    const noBirth = await mkChild(A);
    await saveCapacitySettings(A, uA, { mode: "STRICT", ageMode: "STRICT", alertPercent: 90 }, null);
    expect(await admit({ child: baby.id, zoneId: zone.id })).toMatchObject({ ok: false, code: "BLOCKED" });
    expect((await admit({ child: ok4.id, zoneId: zone.id })).ok).toBe(true);
    expect((await admit({ child: noBirth.id, zoneId: zone.id })).ok).toBe(true);                              // sin fecha de nacimiento no se puede juzgar
    await saveCapacitySettings(A, uA, { mode: "STRICT", ageMode: "WARN", alertPercent: 90 }, null);
    const w = await admit({ child: (await mkChild(A, new Date(Date.now() - 4 * 30.5 * 86400000).toISOString().slice(0, 10))).id, zoneId: zone.id });
    expect(w.ok).toBe(true); if (w.ok) expect(w.warnings[0]).toContain("Edad fuera del rango");
    // horario de atención: un horario sin ningún tramo hoy deja cerrado
    const closed = JSON.stringify({ 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] });
    await saveCapacitySettings(A, uA, { mode: "STRICT", ageMode: "OFF", alertPercent: 90 }, closed);
    expect(await admit()).toMatchObject({ ok: false, code: "BLOCKED", issues: ["Fuera del horario de atención"] });
    expect((await admit({ canOverride: true, overrideReason: "Evento privado fuera de horario" })).ok).toBe(true);
    await saveCapacitySettings(A, uA, { mode: "STRICT", ageMode: "WARN", alertPercent: 90 }, null);
    expect((await admit()).ok).toBe(true);
  }, 120000);

  it("tickets: correlativo por establecimiento, condiciones congeladas, reimpresiones contadas y aislados por tenant", async () => {
    await reset(A); await reset(B); await setCap(A, 20); await setCap(B, 20);
    await saveTimeSettings(A, uA, { warningMinutes: 5, graceMinutes: 5 }, true);
    await saveOverageRule(A, uA, { mode: "PER_MINUTE", blockMinutes: 15, blockPriceCents: null, rounding: "UP" });
    const base = Number((await db.playgroundTicket.aggregate({ where: { tenantId: A }, _max: { number: true } }))._max.number ?? 0);
    const r1 = await admit(), r2 = await admit();
    if (!r1.ok || !r2.ok) throw new Error("ingresos no registrados");
    expect([r1.ticketNumber, r2.ticketNumber]).toEqual([base + 1, base + 2]);
    const rB = await admit({ tenantId: B, rate: { id: (await db.playgroundRate.findFirstOrThrow({ where: { tenantId: B } })).id, name: "1h", minutes: 60, priceCents: 2000, extraMinuteCents: 50 } });
    expect(rB.ok && rB.ticketNumber).toBe(1);                                                                 // cada establecimiento lleva su propio correlativo
    const t1 = await loadTicket(A, r1.sessionId);
    expect(t1!.view.terms.conditions).toEqual(["Tolerancia: 5 min sin costo después del tiempo contratado.", "Tiempo adicional: S/ 0.50 por minuto (se cobra todo lo iniciado)."]);
    expect(t1!.view.businessName).toBe(`${tag}-A`);
    expect(await loadTicket(B, r1.sessionId)).toBeNull();                                                      // otro establecimiento no ve este ticket
    expect((await ticketNumbers(B, [r1.sessionId])).size).toBe(0);
    // cambiar las reglas después NO altera lo ya impreso en el ticket emitido
    await saveTimeSettings(A, uA, { warningMinutes: 5, graceMinutes: 0 }, true);
    await saveOverageRule(A, uA, { mode: "PER_BLOCK", blockMinutes: 10, blockPriceCents: 300, rounding: "UP" });
    expect((await loadTicket(A, r1.sessionId))!.view.terms.conditions[0]).toContain("Tolerancia: 5 min");
    const r3 = await admit();
    expect(r3.ok && (await loadTicket(A, r3.sessionId))!.view.terms.conditions.join(" ")).toContain("S/ 3.00 por bloque de 10 min");
    // reimpresiones
    expect(await recordPrint(A, uA, r1.sessionId)).toBe(0);
    expect(await recordPrint(A, uA, r1.sessionId)).toBe(1);
    expect((await loadTicket(A, r1.sessionId))!.printCount).toBe(2);
    await expect(recordPrint(B, uB, r1.sessionId)).rejects.toThrow();                                          // no se puede imprimir el ticket de otro establecimiento
    // inmutable en la base
    await expectDbRejection(db.$executeRaw`UPDATE "PlaygroundTicket" SET "terms" = '{}' WHERE "sessionId" = ${r1.sessionId}`, /no se edita|solo se reimprime/);
    // idempotente y con PDF válido
    expect(await ensureTicket(A, uA, r1.sessionId)).toBe(r1.ticketNumber);
    const pdf = ticketPdf((await loadTicket(A, r1.sessionId))!).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true); expect(pdf).toContain(`(${ticketCode(r1.ticketNumber!)})`);
  }, 120000);

  it("cobro con regla por bloque y por minuto con redondeo: el excedente sale según la regla y la cuponera solo cubre el tiempo contratado en bloque", async () => {
    await reset(A); await setCap(A, 20);
    await saveTimeSettings(A, uA, { warningMinutes: 5, graceMinutes: 0 }, true);
    const mk = async (minsAgo: number) => {
      const r = await admit(); if (!r.ok) throw new Error("ingreso");
      await db.playgroundSession.update({ where: { id: r.sessionId }, data: { checkInAt: new Date(Date.now() - minsAgo * 60000 + 15_000) } });   // 15 s de margen para que el cálculo sea estable
      return r.sessionId;
    };
    const extra = async (sid: string) => (await quotePlayground(A, sid)).items.find((i) => i.kind === "EXTRA_MINUTES");
    // 25 min pasados de los 60 (85 min dentro)
    await saveOverageRule(A, uA, { mode: "PER_MINUTE", blockMinutes: 15, blockPriceCents: null, rounding: "UP" });
    const s1 = await mk(85);
    expect(await extra(s1)).toMatchObject({ quantity: 25, unitPriceCents: 50, totalCents: 1250 });               // 24 min 45 s → 25 (todo minuto iniciado)
    await saveOverageRule(A, uA, { mode: "PER_MINUTE", blockMinutes: 15, blockPriceCents: null, rounding: "DOWN" });
    expect(await extra(s1)).toMatchObject({ quantity: 24, totalCents: 1200 });
    await saveOverageRule(A, uA, { mode: "PER_BLOCK", blockMinutes: 15, blockPriceCents: 500, rounding: "UP" });
    expect(await extra(s1)).toMatchObject({ description: "Bloques de 15 min excedidos", quantity: 2, unitPriceCents: 500, totalCents: 1000 });
    await saveOverageRule(A, uA, { mode: "PER_BLOCK", blockMinutes: 15, blockPriceCents: null, rounding: "NEAREST" });
    expect(await extra(s1)).toMatchObject({ quantity: 2, unitPriceCents: 750, totalCents: 1500 });                // 24,75 min → 1,65 bloques → 2; sin precio fijado: 15 × S/ 0,50
    // con cuponera: por bloque el excedente se cobra aparte
    const kid = await db.playgroundSession.findFirstOrThrow({ where: { id: s1 } });
    await db.child.update({ where: { id: kid.childId }, data: { prepaidMinutes: 100 } });
    const q = await quotePlayground(A, s1);
    expect(q.prepaidMinutesUsed).toBe(60);                                                                       // solo el tiempo contratado
    const sale = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: s1, pay: { first: "EFECTIVO", firstAmountCents: null }, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } });
    expect((await db.sale.findFirstOrThrow({ where: { id: sale.saleId } })).totalCents).toBe(q.totalCents);
    expect(q.totalCents).toBe(1500);                                                                              // base cubierta por la cuponera; solo se cobra el excedente
    await saveOverageRule(A, uA, { mode: "PER_MINUTE", blockMinutes: 15, blockPriceCents: null, rounding: "UP" });
  }, 120000);

  it("ocupación y panel principal: niños dentro, disponibles, porcentaje, próximos ingresos por reserva y alertas", async () => {
    await reset(A); await setCap(A, 10);
    const zocc = await db.playZone.create({ data: { tenantId: A, name: `Z-occ-${tag}`, capacity: 2 } });
    await admit({ zoneId: zocc.id });
    for (let i = 0; i < 8; i++) await admit();
    const hh = String(new Date(Date.now() - 5 * 3600_000 + 30 * 60_000).getUTCHours()).padStart(2, "0");
    const lima = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const limaNow = new Date(Date.now() - 5 * 3600_000);
    const start = new Date(limaNow.getTime() + 30 * 60_000);
    const hhmm = `${String(start.getUTCHours()).padStart(2, "0")}:${String(start.getUTCMinutes()).padStart(2, "0")}`;
    void hh;
    await db.reservation.create({ data: { tenantId: A, serviceType: "LUDOTECA", contactName: "Familia Cumple", date: lima, startTime: hhmm, endTime: "23:59", attendees: 5, status: "CONFIRMED", totalAmountCents: 0, createdById: uA } });
    const o = await getOccupancy(A);
    expect(o.general).toMatchObject({ present: 9, capacity: 10, available: 1, percent: 90, level: "HIGH" });
    expect(o.zones.find((z) => z.id === zocc.id)!.view).toMatchObject({ present: 1, capacity: 2, percent: 50, level: "OK" });
    expect(o.confirmedToday).toBe(1);
    if (limaNow.getUTCHours() < 23) { expect(o.upcoming.attendees).toBe(5); expect(o.alerts.join(" ")).toContain("se superaría el aforo (9 + 5 > 10)"); }
    expect(o.alerts.join(" ")).toContain("Aforo general al 90 %");
    const d = await getDashboard(A, new Set(["playgroundEnding", "occupancy"] as const));
    expect(d.ending!.items).toHaveLength(9);
    expect(d.occupancy!.general.present).toBe(9);
    await closeAll(B);
    expect((await getDashboard(B, new Set(["playgroundEnding", "occupancy"] as const))).ending!.items).toHaveLength(0);   // aislamiento: no ve los 9 niños de A
  }, 120000);

  it("ajustes: aislados por establecimiento", async () => {
    await saveCapacitySettings(A, uA, { mode: "WARN", ageMode: "OFF", alertPercent: 70 }, null);
    expect((await getCapacityConfig(B)).settings.mode).toBe("STRICT");
    expect((await getCapacityConfig(A)).settings).toMatchObject({ mode: "WARN", ageMode: "OFF", alertPercent: 70 });
    await saveTicketSettings(A, uA, { paperMm: 58, autoOpen: false, showTerms: false, showQr: true, footerMessage: "Gracias" });
    await expectDbRejection(db.$executeRaw`UPDATE "PlaygroundTicketSettings" SET "paperMm" = 70 WHERE "tenantId" = ${A}`, /CHECK/i);
  }, 120000);

  it("ticket por WhatsApp: no se simula. Sin configuración o sin teléfono dice por qué; dentro de la ventana de 24 h envía el PDF por la API", async () => {
    await reset(A); await setCap(A, 20);
    const guardian = await db.guardian.create({ data: { tenantId: A, fullName: "Rosa Quispe", phone: "987654321", phoneDigits: "987654321" } });
    const kid = await mkChild(A);
    await db.childGuardian.create({ data: { tenantId: A, childId: kid.id, guardianId: guardian.id, canPickup: true } });
    const r = await admit({ child: kid.id });
    if (!r.ok) throw new Error("ingreso");
    const sent: { to: string; type: string; filename?: string; caption?: string }[] = [];
    const impl = (async (input: URL | string, init?: RequestInit) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith("/media")) return new Response(JSON.stringify({ id: "1234567890123" }));
      if (u.pathname.endsWith("/messages")) { const b = JSON.parse(String(init!.body)); sent.push({ to: b.to, type: b.type, filename: b.document?.filename, caption: b.document?.caption }); return new Response(JSON.stringify({ messages: [{ id: `wamid.${tag}.${sent.length}` }] })); }
      return new Response("{}");
    }) as unknown as Fetch;
    expect(await sendTicketWhatsApp({ tenantId: A, userId: uA, sessionId: r.sessionId, fetchImpl: impl })).toMatchObject({ ok: false, reason: expect.stringContaining("no está configurado") });
    await saveConfig(A, uA, configSchema.parse({ phoneNumberId: `${Date.now()}1`, wabaId: `${Date.now()}9`, accessToken: "EAA" + "x".repeat(40), appSecret: "a".repeat(32) }));
    await db.whatsAppConfig.update({ where: { tenantId: A }, data: { enabled: true, lastTestOk: true } });
    expect(await sendTicketWhatsApp({ tenantId: A, userId: uA, sessionId: r.sessionId, fetchImpl: impl })).toMatchObject({ ok: false, reason: expect.stringContaining("24 h") });   // el apoderado nunca escribió
    expect(sent).toHaveLength(0);
    await db.whatsAppConversation.updateMany({ where: { tenantId: A, waId: "51987654321" }, data: { lastInboundAt: new Date() } });   // el apoderado escribió ahora: ventana de 24 h abierta
    expect(await sendTicketWhatsApp({ tenantId: A, userId: uA, sessionId: r.sessionId, fetchImpl: impl })).toEqual({ ok: true });
    expect(sent).toEqual([{ to: "51987654321", type: "document", filename: `ticket-${ticketCode(r.ticketNumber!)}.pdf`, caption: expect.stringContaining(`Ticket ${ticketCode(r.ticketNumber!)}`) }]);
    expect((await loadTicket(A, r.sessionId))!.sentAt).not.toBeNull();
    // un apoderado sin teléfono
    await db.guardian.update({ where: { id: guardian.id }, data: { phone: null, phoneDigits: null } });
    expect(await sendTicketWhatsApp({ tenantId: A, userId: uA, sessionId: r.sessionId, fetchImpl: impl })).toMatchObject({ ok: false, reason: expect.stringContaining("teléfono") });
    // otro establecimiento no puede enviar este ticket
    expect(await sendTicketWhatsApp({ tenantId: B, userId: uB, sessionId: r.sessionId, fetchImpl: impl })).toMatchObject({ ok: false, reason: "Este ingreso no tiene ticket" });
  }, 120000);
});
