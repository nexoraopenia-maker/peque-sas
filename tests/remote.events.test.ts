import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { BillingError, openCashSession, payReservation } from "@/lib/billing/service";
import { createReservation, completeReservation, confirmReservation } from "@/lib/reservations/service";
import {
  addCustomLine, addExtraLine, assignStaff, consumeKits, eventDetail, kitStatus, listCatalog, refundReservation, refundable, refundsBetween, removeLine, resolveSelection,
  saveExtra, savePackage, setCatalogActive, unassignStaff, updateReservation,
} from "@/lib/reservations/events";
import { getReport } from "@/lib/reports/service";
import { saveLoyaltyConfig } from "@/lib/marketing/loyalty";
import { limaDate } from "@/lib/utils/date";
import { addDays } from "@/lib/reservations/calendar";

// Fase 6b. Contra la base de pruebas (RUN_REMOTE_TESTS=1). Crea datos con prefijo único y los borra al terminar.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__ev_${Date.now()}`;
const FUTURE = addDays(limaDate(), 20), FUTURE2 = addDays(limaDate(), 21);
let planId = "", A = "", B = "", owner = "", ownerB = "", staffA = "", globos = "", vasos = "", prodB = "", spBig = "", spSmall = "", spB = "";
let pkgId = "", extraGuest = "", extraFixed = "", extraKit = "";
let n = 0;
const key = () => `k-${tag}-${++n}`.slice(0, 60).padEnd(12, "x");
const mkRes = async (over: Partial<Parameters<typeof createReservation>[0]> = {}, tenant = A, user = owner) =>
  createReservation({ tenantId: tenant, userId: user, serviceType: "CUMPLEANOS", spaceId: tenant === A ? spBig : spB, contactName: "Contacto Prueba", contactPhone: "987654321", date: FUTURE, startTime: "10:00", endTime: "12:00", attendees: 20, totalAmountCents: 0, advanceRequiredCents: 0, ...over });
const row = (id: string) => db.reservation.findFirstOrThrow({ where: { id } });
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };

run("Fase 6b: eventos y shows (base de pruebas)", () => {
  beforeAll(async () => {
    process.env.AUTH_SECRET ??= "s".repeat(48);
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    const mk = async (s: string) => (await db.tenant.create({ data: { name: `${tag}-${s}`, businessType: "t", planId, modules: ["RESERVATIONS", "PLAYGROUND", "DAYCARE", "INVENTORY", "MARKETING"], playgroundCapacity: 25 } })).id;
    A = await mk("A"); B = await mk("B");
    owner = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Dueña A", role: "OWNER", tenantId: A, passwordHash: "x" } })).id;
    staffA = (await db.user.create({ data: { email: `${tag}-s@example.test`, name: "Animador A", role: "RECEPTION", tenantId: A, passwordHash: "x" } })).id;
    ownerB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "Dueña B", role: "OWNER", tenantId: B, passwordHash: "x" } })).id;
    const prod = async (t: string, name: string, stock: number) => (await db.product.create({ data: { tenantId: t, name, sku: `${tag}-${name}`.slice(0, 40), stock, priceCents: 100 } })).id;
    globos = await prod(A, "Globos", 100); vasos = await prod(A, "Vasos", 10); prodB = await prod(B, "Insumo B", 5);
    spBig = (await db.reservationSpace.create({ data: { tenantId: A, name: "Salón grande", capacity: 40 } })).id;
    spSmall = (await db.reservationSpace.create({ data: { tenantId: A, name: "Sala pequeña", capacity: 15 } })).id;
    spB = (await db.reservationSpace.create({ data: { tenantId: B, name: "Sala de B", capacity: 40 } })).id;
    await openCashSession(A, owner, 100_000);
  }, 240000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["loyaltyLedger", "loyaltyConfig", "childGuardian", "guardian", "child", "refund", "reservationKitUse", "reservationStaff", "reservationLine", "eventExtra", "eventPackage", "reservationChecklistItem", "stockConsumption", "stockMovementDetail", "stockMovement", "saleRefund", "cashMovement", "salePayment", "saleArea", "saleItem", "sunatDocument", "sale", "reservation", "scheduleBlock", "reservationSpace", "product", "cashRegisterSession", "playgroundSession", "auditLog", "user"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 240000);

  it("catálogo: se valida lo que entra, los nombres no se repiten y cada establecimiento solo ve y toca lo suyo", async () => {
    pkgId = await savePackage(A, { name: "Cumpleaños básico", serviceType: "CUMPLEANOS", basePriceCents: 25000, durationMinutes: 120, includedGuests: 15, advanceBp: 5000, checklist: ["Decorar el salón", "Preparar torta", "x"] });
    await savePackage(A, { name: "Ludoteca fiesta", serviceType: "LUDOTECA", basePriceCents: 10000, durationMinutes: 60, includedGuests: 5, advanceBp: 0, checklist: [] });
    extraGuest = await saveExtra(A, { name: "Piñata por invitado", priceCents: 350, unit: "PER_GUEST", kit: [] });
    extraFixed = await saveExtra(A, { name: "Animador", priceCents: 8000, unit: "PER_HOUR", kit: [] });
    extraKit = await saveExtra(A, { name: "Kit de globos y vasos", priceCents: 500, unit: "PER_GUEST", kit: [{ productId: globos, quantity: 2 }, { productId: vasos, quantity: 1 }] });
    const cat = await listCatalog(A);
    expect(cat.packages.map((p) => p.name).sort()).toEqual(["Cumpleaños básico", "Ludoteca fiesta"]);
    expect(cat.packages.find((p) => p.id === pkgId)!.checklist).toEqual(["Decorar el salón", "Preparar torta"]);     // descarta tareas de 1 carácter
    expect(cat.extras.find((x) => x.id === extraKit)!.kit).toEqual([{ productId: globos, quantity: 2 }, { productId: vasos, quantity: 1 }]);
    await expect(savePackage(A, { name: "Cumpleaños básico", serviceType: "CUMPLEANOS", basePriceCents: 1, durationMinutes: 60, includedGuests: 0, advanceBp: 0, checklist: [] })).rejects.toThrow(/Ya existe un paquete/);
    await expect(savePackage(A, { name: "Malo", serviceType: "OTRO", basePriceCents: 1, durationMinutes: 60, includedGuests: 0, advanceBp: 0, checklist: [] })).rejects.toThrow(/Servicio no válido/);
    await expect(savePackage(A, { name: "Malo", serviceType: "EVENTO", basePriceCents: -5, durationMinutes: 60, includedGuests: 0, advanceBp: 0, checklist: [] })).rejects.toThrow(/Precio/);
    await expect(savePackage(A, { name: "Malo", serviceType: "EVENTO", basePriceCents: 100, durationMinutes: 60, includedGuests: 0, advanceBp: 10001, checklist: [] })).rejects.toThrow(/Adelanto/);
    await expect(saveExtra(A, { name: "Animador", priceCents: 1, unit: "FIXED", kit: [] })).rejects.toThrow(/Ya existe un extra/);
    await expect(saveExtra(A, { name: "Mala unidad", priceCents: 1, unit: "POR_DIA", kit: [] })).rejects.toThrow(/Unidad/);
    await expect(saveExtra(A, { name: "Insumo ajeno", priceCents: 1, unit: "FIXED", kit: [{ productId: prodB, quantity: 1 }] })).rejects.toThrow(/no existe en tu inventario/);     // insumo de otro establecimiento
    await expect(saveExtra(A, { name: "Repetido", priceCents: 1, unit: "FIXED", kit: [{ productId: globos, quantity: 1 }, { productId: globos, quantity: 2 }] })).rejects.toThrow(/no puede repetirse/);
    expect((await listCatalog(B)).packages).toHaveLength(0);                                                          // B no ve nada de A
    await expect(setCatalogActive(B, "PACKAGE", pkgId, false)).rejects.toThrow(/no encontrado/);                         // ni puede desactivarlo
    expect((await listCatalog(A, { activeOnly: true })).packages).toHaveLength(2);
  });

  it("alta con paquete y extras: el SERVIDOR calcula el total con el catálogo, sugiere el adelanto y guarda líneas y checklist junto con la reserva", async () => {
    const sel = await resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 20, startTime: "10:00", endTime: "12:00", packageId: pkgId, extras: [{ id: extraGuest, qty: 1 }, { id: extraFixed, qty: 1 }], discountCents: 1500 });
    expect(sel.lines.map((l) => [l.name, l.quantity, l.totalCents])).toEqual([["Cumpleaños básico", 1, 25000], ["Piñata por invitado", 20, 7000], ["Animador", 2, 16000], ["Descuento", 1, -1500]]);
    expect(sel.pkg).toMatchObject({ name: "Cumpleaños básico", advanceBp: 5000, checklist: ["Decorar el salón", "Preparar torta"] });
    const total = sel.lines.reduce((s, l) => s + l.totalCents, 0);
    expect(total).toBe(46500);
    const id = await mkRes({ attendees: 20, totalAmountCents: total, advanceRequiredCents: 23250, packageName: sel.pkg!.name, lines: sel.lines, checklist: sel.pkg!.checklist });
    const d = await eventDetail(A, id);
    expect(d.lines.map((l) => l.totalCents).sort((a, b) => a - b)).toEqual([-1500, 7000, 16000, 25000]);
    expect((await db.reservationChecklistItem.findMany({ where: { tenantId: A, reservationId: id } })).map((c) => c.label).sort()).toEqual(["Decorar el salón", "Preparar torta"]);
    expect(await row(id)).toMatchObject({ totalAmountCents: 46500, advanceRequiredCents: 23250, advancePaidCents: 0, packageName: "Cumpleaños básico" });
    // reglas: paquete de otro tipo de servicio, de otro establecimiento, inactivo, extra ajeno y cantidades absurdas
    await expect(resolveSelection(A, { serviceType: "EVENTO", attendees: 5, startTime: "10:00", endTime: "11:00", packageId: pkgId })).rejects.toThrow(/otro tipo de servicio/);
    await expect(resolveSelection(B, { serviceType: "CUMPLEANOS", attendees: 5, startTime: "10:00", endTime: "11:00", packageId: pkgId })).rejects.toThrow(/no válido o inactivo/);
    await expect(resolveSelection(B, { serviceType: "CUMPLEANOS", attendees: 5, startTime: "10:00", endTime: "11:00", extras: [{ id: extraGuest, qty: 1 }] })).rejects.toThrow(/Algún extra no es válido/);
    await expect(resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 5, startTime: "10:00", endTime: "11:00", extras: [{ id: extraGuest, qty: 0 }] })).rejects.toThrow(/Cantidad/);
    await expect(resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 5, startTime: "10:00", endTime: "11:00", packageId: pkgId, discountCents: 99_999_999 })).rejects.toThrow(/descuento no puede superar/);
    await setCatalogActive(A, "EXTRA", extraFixed, false);
    await expect(resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 5, startTime: "10:00", endTime: "11:00", extras: [{ id: extraFixed, qty: 1 }] })).rejects.toThrow(/Algún extra no es válido/);
    await setCatalogActive(A, "EXTRA", extraFixed, true);
  });

  it("si la reserva no cabe (espacio ocupado) NO quedan líneas ni checklist huérfanos: la creación es atómica", async () => {
    const sel = await resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 10, startTime: "10:00", endTime: "12:00", packageId: pkgId });
    const linesBefore = await db.reservationLine.count({ where: { tenantId: A } }), checkBefore = await db.reservationChecklistItem.count({ where: { tenantId: A } });
    await expect(mkRes({ attendees: 10, totalAmountCents: 25000, lines: sel.lines, checklist: sel.pkg!.checklist })).rejects.toThrow(/espacio ya está reservado/);
    expect([await db.reservationLine.count({ where: { tenantId: A } }), await db.reservationChecklistItem.count({ where: { tenantId: A } })]).toEqual([linesBefore, checkBefore]);
    expect(await db.reservationLine.count({ where: { tenantId: A, reservation: { is: { id: "no-existe" } } } })).toBe(0);
  });

  it("el precio de la reserva es una instantánea: cambiar el catálogo no altera reservas existentes", async () => {
    const sel = await resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 12, startTime: "14:00", endTime: "16:00", packageId: pkgId });
    const id = await mkRes({ startTime: "14:00", endTime: "16:00", attendees: 12, totalAmountCents: 25000, lines: sel.lines });
    await savePackage(A, { id: pkgId, name: "Cumpleaños básico", serviceType: "CUMPLEANOS", basePriceCents: 99900, durationMinutes: 120, includedGuests: 15, advanceBp: 5000, checklist: [] });
    expect((await eventDetail(A, id)).lines.map((l) => l.totalCents)).toEqual([25000]);
    expect((await row(id)).totalAmountCents).toBe(25000);
    await savePackage(A, { id: pkgId, name: "Cumpleaños básico", serviceType: "CUMPLEANOS", basePriceCents: 25000, durationMinutes: 120, includedGuests: 15, advanceBp: 5000, checklist: ["Decorar el salón", "Preparar torta"] });
  });

  it("añadir y quitar líneas recalcula el total y el adelanto sugerido; una reserva anterior (total manual) pasa a «Total acordado»; no se puede bajar del cobrado", async () => {
    const legacy = await mkRes({ date: FUTURE2, startTime: "10:00", endTime: "12:00", attendees: 10, totalAmountCents: 30000, advanceRequiredCents: 10000 });
    expect((await eventDetail(A, legacy)).lines).toEqual([]);
    expect((await addExtraLine(A, legacy, extraGuest, 1)).total).toBe(30000 + 3500);                   // 10 invitados × 3.50
    expect((await eventDetail(A, legacy)).lines.map((l) => l.name).sort()).toEqual(["Piñata por invitado", "Total acordado"]);
    expect((await row(legacy)).advanceRequiredCents).toBe(10000);                                       // sin paquete: se conserva
    expect((await addCustomLine(A, legacy, "Descuento por fidelidad", -3000)).total).toBe(30500);
    await expect(addCustomLine(A, legacy, "Cero", 0)).rejects.toThrow(/Importe inválido/);
    await expect(addCustomLine(A, legacy, "ab", 100)).rejects.toThrow(/Describe el concepto/);
    // con paquete: el adelanto sugerido sigue al total
    const sel = await resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 10, startTime: "16:30", endTime: "18:30", packageId: pkgId });
    const withPkg = await mkRes({ date: FUTURE2, startTime: "16:30", endTime: "18:30", attendees: 10, totalAmountCents: 25000, advanceRequiredCents: 12500, lines: sel.lines });
    expect((await addExtraLine(A, withPkg, extraFixed, 1)).required).toBe(Math.round((25000 + 16000 > 0 ? 25000 + 8000 * 2 : 0) * 0.5));     // animador 2 h
    const detail = await eventDetail(A, withPkg);
    await removeLine(A, withPkg, detail.lines.find((l) => l.name === "Animador")!.id);
    expect(await row(withPkg)).toMatchObject({ totalAmountCents: 25000, advanceRequiredCents: 12500 });
    // lo ya cobrado manda: no se puede dejar el total por debajo
    await payReservation({ tenantId: A, userId: owner, reservationId: withPkg, amountCents: 12500, pay: cash, idempotencyKey: key() });
    await expect(removeLine(A, withPkg, detail.lines.find((l) => l.kind === "PACKAGE")!.id)).rejects.toThrow(/devuelve primero la diferencia/);
    await expect(addCustomLine(A, withPkg, "Descuento enorme", -20000)).rejects.toThrow(/devuelve primero la diferencia/);
    expect((await row(withPkg)).totalAmountCents).toBe(25000);
    // otro establecimiento no puede tocar las líneas
    await expect(addExtraLine(B, withPkg, extraGuest, 1)).rejects.toThrow(/Reserva no encontrada/);
    await expect(removeLine(B, withPkg, detail.lines[0]!.id)).rejects.toThrow(/Reserva no encontrada/);
  });

  it("reprogramar: vuelve a comprobar espacio, bloqueos, capacidad y pasado; se descuenta a sí misma; recalcula lo que depende de invitados y horas", async () => {
    const sel = await resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 20, startTime: "09:00", endTime: "10:00", extras: [{ id: extraGuest, qty: 1 }, { id: extraFixed, qty: 1 }] });
    const total0 = sel.lines.reduce((s, l) => s + l.totalCents, 0);
    const a = await mkRes({ date: addDays(FUTURE, 5), startTime: "09:00", endTime: "10:00", attendees: 20, totalAmountCents: total0, lines: sel.lines });
    const b = await mkRes({ date: addDays(FUTURE, 5), startTime: "13:00", endTime: "14:00", attendees: 10, totalAmountCents: 0 });
    expect(total0).toBe(20 * 350 + 8000);
    const edit = (id: string, over: object) => updateReservation({ tenantId: A, reservationId: id, date: addDays(FUTURE, 5), startTime: "09:00", endTime: "10:00", attendees: 20, spaceId: spBig, contactName: "Contacto Prueba", ...over });
    // se descuenta a sí misma: ampliar su propio horario no choca consigo
    const r1 = await edit(a, { endTime: "11:00" });
    expect(r1).toMatchObject({ moved: true, total: 20 * 350 + 8000 * 2 });                             // el animador pasa a 2 horas
    const r2 = await edit(a, { endTime: "11:00", attendees: 30 });
    expect(r2.total).toBe(30 * 350 + 8000 * 2);                                                         // la piñata pasa a 30 invitados
    expect(await row(a)).toMatchObject({ attendees: 30, endTime: "11:00", totalAmountCents: 30 * 350 + 16000 });
    // choque con otra reserva del mismo espacio
    await expect(edit(b, { startTime: "10:30", endTime: "11:30", attendees: 10 })).rejects.toThrow(/ya está reservado/);
    // espacio pequeño: no admite 30
    await expect(edit(a, { spaceId: spSmall, attendees: 30 })).rejects.toThrow(/admite hasta 15/);
    // bloqueo de horario
    await db.scheduleBlock.create({ data: { tenantId: A, date: addDays(FUTURE, 5), startTime: "15:00", endTime: "17:00", reason: "Mantenimiento", createdById: owner } });
    await expect(edit(b, { startTime: "15:30", endTime: "16:30", attendees: 10 })).rejects.toThrow(/Horario bloqueado: Mantenimiento/);
    // pasado y datos inválidos
    await expect(edit(b, { date: addDays(limaDate(), -1) })).rejects.toThrow(/fecha pasada/);
    await expect(edit(b, { startTime: "12:00", endTime: "11:00" })).rejects.toThrow(/posterior/);
    await expect(edit(b, { attendees: 0 })).rejects.toThrow(/asistentes/);
    await expect(edit(b, { contactName: "  " })).rejects.toThrow(/nombre del contacto/);
    // el recordatorio vuelve a quedar pendiente solo si cambia fecha u hora
    await db.reservation.update({ where: { id: b }, data: { reminderSentAt: new Date() } });
    await edit(b, { startTime: "13:00", endTime: "14:00", attendees: 10, notes: "solo una nota" });
    expect((await row(b)).reminderSentAt).not.toBeNull();
    await edit(b, { date: addDays(FUTURE, 6), startTime: "13:00", endTime: "14:00", attendees: 10 });
    expect((await row(b)).reminderSentAt).toBeNull();
    // otro establecimiento, estados cerrados y lo ya cobrado
    await expect(updateReservation({ tenantId: B, reservationId: a, date: FUTURE, startTime: "10:00", endTime: "11:00", attendees: 5, spaceId: spB, contactName: "Intruso" })).rejects.toThrow(/Reserva no encontrada/);
    const done = await mkRes({ date: addDays(FUTURE, 7), totalAmountCents: 0 });
    await confirmReservation(A, done); await completeReservation(A, done, owner);
    await expect(edit(done, { date: addDays(FUTURE, 7) })).rejects.toThrow(/pendientes o confirmadas/);
  });

  it("reprogramar con cupo compartido (ludoteca) respeta el aforo sin contarse a sí misma, y dos reprogramaciones simultáneas no superan el espacio", async () => {
    const date = addDays(FUTURE, 9);
    const l1 = await mkRes({ serviceType: "LUDOTECA", spaceId: null, date, startTime: "10:00", endTime: "11:00", attendees: 20 });
    const l2 = await mkRes({ serviceType: "LUDOTECA", spaceId: null, date, startTime: "12:00", endTime: "13:00", attendees: 20 });
    const ed = (id: string, over: object) => updateReservation({ tenantId: A, reservationId: id, date, startTime: "10:00", endTime: "11:00", attendees: 20, contactName: "Contacto Prueba", ...over });
    await expect(ed(l2, { startTime: "10:00", endTime: "11:00" })).rejects.toThrow(/Sin cupo suficiente/);              // 20 + 20 > 25
    await expect(ed(l1, { attendees: 25 })).resolves.toMatchObject({ moved: true });                                    // 25 ≤ 25: no se cuenta a sí misma
    await expect(ed(l1, { attendees: 26 })).rejects.toThrow(/Sin cupo suficiente/);
    // carrera: dos reservas distintas quieren el mismo espacio y horario; SQLite serializa y gana exactamente una
    const x = await mkRes({ date: addDays(FUTURE, 10), startTime: "08:00", endTime: "09:00", attendees: 5 }), y = await mkRes({ date: addDays(FUTURE, 10), startTime: "20:00", endTime: "21:00", attendees: 5 });
    const mv = (id: string) => updateReservation({ tenantId: A, reservationId: id, date: addDays(FUTURE, 10), startTime: "14:00", endTime: "15:00", attendees: 5, spaceId: spBig, contactName: "Carrera" });
    const res = await Promise.allSettled([mv(x), mv(y)]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.reservation.count({ where: { tenantId: A, spaceId: spBig, date: addDays(FUTURE, 10), startTime: "14:00", status: { in: ["PENDING", "CONFIRMED"] } } })).toBe(1);
  });

  it("devoluciones: con motivo, ligadas al turno, en efectivo salen del cajón; nunca más de lo cobrado; idempotentes y a prueba de doble clic y de carreras", async () => {
    const id = await mkRes({ date: addDays(FUTURE, 12), totalAmountCents: 40000, advanceRequiredCents: 20000 });
    await payReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 20000, pay: cash, idempotencyKey: key() });
    const session = await db.cashRegisterSession.findFirstOrThrow({ where: { tenantId: A, status: "OPEN" } });
    const ref = (over: Partial<Parameters<typeof refundReservation>[0]> = {}) => refundReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 5000, method: "EFECTIVO", reason: "El cliente canceló parte del servicio", idempotencyKey: key(), ...over });
    await expect(ref({ reason: "no" })).rejects.toThrow(/motivo/);
    await expect(ref({ amountCents: 0 })).rejects.toThrow(/Monto inválido/);
    await expect(ref({ amountCents: 20001 })).rejects.toThrow(/Solo se pueden devolver S\/ 200\.00/);
    await expect(ref({ idempotencyKey: "corta" })).rejects.toThrow(/Solicitud inválida/);
    const k1 = key();
    const first = await ref({ idempotencyKey: k1 });
    expect(first).toMatchObject({ duplicate: false, paidAfterCents: 15000 });
    expect(await ref({ idempotencyKey: k1 })).toMatchObject({ duplicate: true, paidAfterCents: 15000, id: first.id });      // doble clic: no devuelve dos veces
    expect(await row(id)).toMatchObject({ advancePaidCents: 15000, totalAmountCents: 40000 });
    expect((await db.cashRegisterSession.findFirstOrThrow({ where: { id: session.id } })).cashRefundsCents).toBe(5000);       // sale del cajón
    expect(await db.refund.count({ where: { tenantId: A, reservationId: id } })).toBe(1);
    expect(await db.refund.findFirstOrThrow({ where: { id: first.id } })).toMatchObject({ amountCents: 5000, method: "EFECTIVO", cashRegisterSessionId: session.id, createdById: owner });
    await expect(db.refund.update({ where: { id: first.id }, data: { amountCents: 1 } })).rejects.toThrow();                // inmutable
    // el cobro posterior sigue respetando el saldo (ahora hay 25000 por cobrar)
    await expect(payReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 25001, pay: cash, idempotencyKey: key() })).rejects.toThrow(/supera el saldo/);
    // método no efectivo: no toca el cajón
    await ref({ amountCents: 2000, method: "YAPE_PLIN" });
    expect((await db.cashRegisterSession.findFirstOrThrow({ where: { id: session.id } })).cashRefundsCents).toBe(5000);
    // carrera: dos devoluciones DISTINTAS que juntas superan lo cobrado (13000 disponibles): solo una pasa
    const race = await Promise.allSettled([ref({ amountCents: 9000, idempotencyKey: key() }), ref({ amountCents: 9000, idempotencyKey: key() })]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await row(id)).advancePaidCents).toBe(4000);
    // misma clave simultánea: una sola fila
    const same = key();
    const dup = await Promise.allSettled([ref({ amountCents: 1000, idempotencyKey: same }), ref({ amountCents: 1000, idempotencyKey: same })]);
    expect(dup.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await db.refund.count({ where: { tenantId: A, idempotencyKey: same } })).toBe(1);
    expect((await row(id)).advancePaidCents).toBe(3000);
    // otro establecimiento y reservas sin cobros / completadas
    await expect(refundReservation({ tenantId: B, userId: ownerB, reservationId: id, amountCents: 100, method: "EFECTIVO", reason: "intento ajeno válido", idempotencyKey: key() })).rejects.toThrow(/Reserva no encontrada/);
    const empty = await mkRes({ date: addDays(FUTURE, 13), totalAmountCents: 1000 });
    await expect(refundReservation({ tenantId: A, userId: owner, reservationId: empty, amountCents: 100, method: "EFECTIVO", reason: "no hay nada cobrado", idempotencyKey: key() })).rejects.toThrow(/nada cobrado/);
    const full = await mkRes({ date: addDays(FUTURE, 14), totalAmountCents: 1000 });
    await payReservation({ tenantId: A, userId: owner, reservationId: full, amountCents: 1000, pay: cash, idempotencyKey: key() });
    await confirmReservation(A, full); await completeReservation(A, full, owner);
    await expect(refundReservation({ tenantId: A, userId: owner, reservationId: full, amountCents: 100, method: "EFECTIVO", reason: "reserva ya completada", idempotencyKey: key() })).rejects.toThrow(/completada/);
  });

  it("lo cobrado CON comprobante electrónico no se devuelve (corresponde nota de crédito); la parte sin comprobante sí", async () => {
    const id = await mkRes({ date: addDays(FUTURE, 15), totalAmountCents: 30000 });
    const p1 = await payReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 10000, pay: cash, idempotencyKey: key() });
    await payReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 20000, pay: cash, idempotencyKey: key() });
    await db.sunatDocument.create({ data: { tenantId: A, kind: "BOLETA", status: "ACCEPTED", acceptedAt: new Date(), provider: "MOCK", serie: "B001", number: 1, issueDate: limaDate(), saleId: p1.saleId, customerDocType: "NONE", customerName: "Cliente", igvBp: 1800, taxableCents: 8475, igvCents: 1525, totalCents: 10000, items: [], createdById: owner } });
    const info = await refundable(db, A, id, 30000);
    expect(info).toMatchObject({ refundableCents: 20000, withVoucherCents: 10000, refundedCents: 0 });
    await expect(refundReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 25000, method: "EFECTIVO", reason: "quiere todo de vuelta", idempotencyKey: key() })).rejects.toThrow(/nota de crédito/);
    await refundReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 20000, method: "EFECTIVO", reason: "devolución de la parte sin comprobante", idempotencyKey: key() });
    expect((await row(id)).advancePaidCents).toBe(10000);
    await expect(refundReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 100, method: "EFECTIVO", reason: "queda solo lo del comprobante", idempotencyKey: key() })).rejects.toThrow(/Solo se pueden devolver S\/ 0\.00/);
    // un comprobante RECHAZADO por SUNAT no impide devolver
    await db.sunatDocument.updateMany({ where: { tenantId: A, saleId: p1.saleId }, data: { status: "REJECTED", acceptedAt: null } });
    expect((await refundable(db, A, id, 10000)).refundableCents).toBe(10000);
  });

  it("el efectivo del cajón limita las devoluciones en efectivo y sin turno abierto no hay devolución", async () => {
    const id = await mkRes({ date: addDays(FUTURE, 16), totalAmountCents: 500_000 });
    await payReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 300_000, pay: { first: "YAPE_PLIN", firstAmountCents: null }, idempotencyKey: key() });   // lo cobrado entró por Yape, no al cajón
    const session = await db.cashRegisterSession.findFirstOrThrow({ where: { tenantId: A, status: "OPEN" } });
    const cashNow = session.openingBalanceCents;                                   // el cajón tiene el sencillo + lo cobrado en efectivo antes
    await expect(refundReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 250_000, method: "EFECTIVO", reason: "más que el efectivo del cajón", idempotencyKey: key() })).rejects.toThrow(/suficiente efectivo/);
    expect((await row(id)).advancePaidCents).toBe(300_000);                          // la transacción se revirtió completa
    expect(await db.refund.count({ where: { tenantId: A, reservationId: id } })).toBe(0);
    await refundReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 250_000, method: "YAPE_PLIN", reason: "se devuelve por el mismo medio", idempotencyKey: key() });
    expect(cashNow).toBeGreaterThan(0);
    await db.cashRegisterSession.update({ where: { id: session.id }, data: { status: "CLOSED", closedAt: new Date() } });
    await expect(refundReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 100, method: "EFECTIVO", reason: "sin turno de caja abierto", idempotencyKey: key() })).rejects.toThrow(/No hay turno de caja abierto/);
    await db.cashRegisterSession.update({ where: { id: session.id }, data: { status: "OPEN", closedAt: null } });
  });

  it("las devoluciones RESTAN de los ingresos del reporte (total, método y día) y se informan aparte", async () => {
    const from = limaDate(), to = limaDate();
    const before = await getReport(A, from, to, "DAY");
    const total = (await db.refund.aggregate({ where: { tenantId: A }, _sum: { amountCents: true } }))._sum.amountCents ?? 0;
    const sales = (await db.sale.aggregate({ where: { tenantId: A }, _sum: { totalCents: true } }))._sum.totalCents ?? 0;
    expect(before.income.refundsCents).toBe(total);
    expect(before.income.totalCents).toBe(sales - total);
    const rf = await refundsBetween(A, new Date(Date.now() - 86_400_000), new Date(Date.now() + 86_400_000));
    expect(rf.totalCents).toBe(total); expect(rf.count).toBeGreaterThan(3);
    expect(rf.byMethod.cash + rf.byMethod.yapePlin + rf.byMethod.card + rf.byMethod.transfer).toBe(total);
    expect((await getReport(B, from, to, "DAY")).income.refundsCents).toBe(0);                                          // B no ve devoluciones de A
  });

  it("kits: se avisa del faltante antes del evento y se descuenta del inventario al completar, una sola vez, dejando constancia del faltante", async () => {
    const sel = await resolveSelection(A, { serviceType: "CUMPLEANOS", attendees: 20, startTime: "10:00", endTime: "12:00", extras: [{ id: extraKit, qty: 1 }] });
    const total = sel.lines.reduce((s, l) => s + l.totalCents, 0);                       // 20 × S/ 5.00
    expect(total).toBe(10000);
    const id = await mkRes({ date: addDays(FUTURE, 18), attendees: 20, totalAmountCents: total, lines: sel.lines });
    const st = await kitStatus(A, id);
    expect(st.map((k) => [k.name, k.need, k.stock, k.short]).sort()).toEqual([["Globos", 40, 100, 0], ["Vasos", 20, 10, 10]]);       // faltan 10 vasos
    await payReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: total, pay: cash, idempotencyKey: key() });
    await confirmReservation(A, id);
    const done = await completeReservation(A, id, owner);
    expect(done.shortages).toEqual(["Vasos: faltaron 10"]);
    expect((await row(id)).status).toBe("COMPLETED");
    expect((await db.product.findFirstOrThrow({ where: { id: globos } })).stock).toBe(60);
    expect((await db.product.findFirstOrThrow({ where: { id: vasos } })).stock).toBe(0);                                          // nunca negativo
    const uses = await db.reservationKitUse.findMany({ where: { tenantId: A, reservationId: id } });
    expect(uses.map((u) => [u.productId === globos ? "globos" : "vasos", u.quantity, u.shortage]).sort()).toEqual([["globos", 40, 0], ["vasos", 10, 10]]);
    const mov = await db.stockMovement.findMany({ where: { tenantId: A, reason: { startsWith: "Kit de evento" } }, orderBy: { quantity: "desc" } });
    expect(mov.map((m) => [m.type, m.quantity, m.stockAfter])).toEqual([["OUT", 40, 60], ["OUT", 10, 0]]);
    // repetir el consumo no descuenta de nuevo
    await db.$transaction(async (tx) => { expect(await consumeKits(tx as never, A, owner, id, FUTURE)).toMatchObject({ consumed: 0 }); });
    expect((await db.product.findFirstOrThrow({ where: { id: globos } })).stock).toBe(60);
    expect((await kitStatus(A, id)).map((k) => k.consumed?.quantity).sort()).toEqual([10, 40]);
    // completar sin insumos en el kit no toca el inventario; y completar requiere el saldo en cero
    const plain = await mkRes({ date: addDays(FUTURE, 19), totalAmountCents: 500 });
    await confirmReservation(A, plain);
    await expect(completeReservation(A, plain, owner)).rejects.toThrow(/saldo pendiente/);
  });

  it("personal: se asigna solo a trabajadores activos del mismo establecimiento, sin repetir y solo en reservas abiertas", async () => {
    const id = await mkRes({ date: addDays(FUTURE, 22), totalAmountCents: 0 });
    await assignStaff(A, id, staffA, "  animador  ");
    const d = await eventDetail(A, id);
    expect(d.staff.map((s) => [s.name, s.label])).toEqual([["Animador A", "animador"]]);
    await expect(assignStaff(A, id, staffA)).rejects.toThrow(/ya está asignado/);
    await expect(assignStaff(A, id, ownerB)).rejects.toThrow(/Trabajador no válido/);                    // trabajador de otro establecimiento
    await expect(assignStaff(B, id, ownerB)).rejects.toThrow(/Reserva no encontrada/);
    await db.user.update({ where: { id: staffA }, data: { isActive: false } });
    const id2 = await mkRes({ date: addDays(FUTURE, 23), totalAmountCents: 0 });
    await expect(assignStaff(A, id2, staffA)).rejects.toThrow(/Trabajador no válido/);                   // inactivo
    await db.user.update({ where: { id: staffA }, data: { isActive: true } });
    await expect(unassignStaff(B, id, staffA)).rejects.toThrow(/no encontrada/);
    await unassignStaff(A, id, staffA);
    expect((await eventDetail(A, id)).staff).toHaveLength(0);
    await confirmReservation(A, id2); await completeReservation(A, id2, owner);
    await expect(assignStaff(A, id2, staffA)).rejects.toThrow(/ya cerrada/);
    expect(BillingError).toBeTruthy();
  });


  it("puntos de fidelización: al devolver dinero se revierten en proporción (con constancia), sin pasar del saldo, sin repetirse y sin tocar a otros", async () => {
    await saveLoyaltyConfig(A, owner, { enabled: true, pointsPerSol: 1, expiryDays: 365, centsPerPoint: 10, maxRedeemPercent: 50 });
    const g = (await db.guardian.create({ data: { tenantId: A, fullName: "Madre Puntos", dni: "71000555", phone: "987000555", phoneDigits: "987000555" } })).id;
    const kid = (await db.child.create({ data: { tenantId: A, fullName: "Niño Puntos" } })).id;
    await db.childGuardian.create({ data: { tenantId: A, childId: kid, guardianId: g, canPickup: true } });
    const id = await mkRes({ date: addDays(FUTURE, 30), childId: kid, totalAmountCents: 40000 });
    await payReservation({ tenantId: A, userId: owner, reservationId: id, amountCents: 20000, pay: cash, idempotencyKey: key() });
    const points = async () => (await db.guardian.findFirstOrThrow({ where: { id: g } })).loyaltyPoints;
    expect(await points()).toBe(200);                                                             // 1 punto por sol cobrado
    const ref = (amountCents: number, idempotencyKey = key()) => refundReservation({ tenantId: A, userId: owner, reservationId: id, amountCents, method: "EFECTIVO", reason: "Devolución con puntos", idempotencyKey });
    const k = key();
    const r1 = await ref(5000, k);
    expect(r1).toMatchObject({ pointsIntended: 50, pointsReversed: 50 });
    expect(await points()).toBe(150);
    const adj = await db.loyaltyLedger.findMany({ where: { tenantId: A, guardianId: g, type: "ADJUST" } });
    expect(adj).toHaveLength(1);
    expect(adj[0]).toMatchObject({ points: -50, balanceAfter: 150, createdById: owner });
    expect(adj[0]!.note).toContain(r1.id); expect(adj[0]!.note).toContain("se preveían 50 puntos y se revirtieron 50");
    // misma clave: no revierte otra vez
    expect(await ref(5000, k)).toMatchObject({ duplicate: true, pointsReversed: 0 });
    expect(await points()).toBe(150);
    // segunda devolución: solo su parte nueva (acumulado proporcional)
    expect(await ref(5000)).toMatchObject({ pointsIntended: 50, pointsReversed: 50 });
    expect(await points()).toBe(100);
    // el apoderado ya canjeó casi todo: se revierte lo que hay y la constancia lo dice; el saldo jamás baja de cero
    await db.$executeRaw`UPDATE "Guardian" SET "loyaltyPoints" = 20 WHERE "id" = ${g}`;
    const r3 = await ref(5000);
    expect(r3).toMatchObject({ pointsIntended: 50, pointsReversed: 20 });
    expect(await points()).toBe(0);
    expect((await db.loyaltyLedger.findFirstOrThrow({ where: { tenantId: A, guardianId: g, type: "ADJUST", note: { contains: r3.id } } }))).toMatchObject({ points: -20, balanceAfter: 0 });
    expect((await db.loyaltyLedger.findFirstOrThrow({ where: { tenantId: A, guardianId: g, note: { contains: r3.id } } })).note).toContain("se preveían 50 puntos y se revirtieron 20");
    // sin puntos disponibles no hay asiento ni error
    const r4 = await ref(1000);
    expect(r4).toMatchObject({ pointsReversed: 0 });
    expect(await db.loyaltyLedger.count({ where: { tenantId: A, guardianId: g, type: "ADJUST" } })).toBe(3);
    // lo devuelto no se acumula más que lo ganado: ya no quedan puntos que revertir aunque se devuelva el resto
    expect(await points()).toBe(0);
    // el libro es inmutable
    await expect(db.loyaltyLedger.update({ where: { id: adj[0]!.id }, data: { points: 0 } })).rejects.toThrow();
    // sin el módulo de marketing no se ganaron puntos, así que no hay nada que revertir
    await db.tenant.update({ where: { id: A }, data: { modules: ["RESERVATIONS", "PLAYGROUND", "DAYCARE", "INVENTORY"] } });
    const nm = await mkRes({ date: addDays(FUTURE, 31), childId: kid, totalAmountCents: 10000 });
    await payReservation({ tenantId: A, userId: owner, reservationId: nm, amountCents: 10000, pay: cash, idempotencyKey: key() });
    expect(await points()).toBe(0);
    expect(await refundReservation({ tenantId: A, userId: owner, reservationId: nm, amountCents: 4000, method: "EFECTIVO", reason: "Sin marketing contratado", idempotencyKey: key() })).toMatchObject({ pointsIntended: 0, pointsReversed: 0 });
    await db.tenant.update({ where: { id: A }, data: { modules: ["RESERVATIONS", "PLAYGROUND", "DAYCARE", "INVENTORY", "MARKETING"] } });
  });

  it("los límites de la base impiden importes incoherentes aunque el código fallara", async () => {
    const id = await mkRes({ date: addDays(FUTURE, 25), totalAmountCents: 1000 });
    await expect(db.reservationLine.create({ data: { tenantId: A, reservationId: id, kind: "EXTRA", name: "x", quantity: 3, unitPriceCents: 100, totalCents: 301 } })).rejects.toThrow();
    await expect(db.refund.create({ data: { tenantId: A, reservationId: id, amountCents: -5, method: "EFECTIVO", reason: "importe negativo", cashRegisterSessionId: "s", createdById: owner } })).rejects.toThrow();
    await expect(db.reservationKitUse.create({ data: { tenantId: A, reservationId: id, lineId: "l", productId: globos, quantity: -1 } })).rejects.toThrow();
    await expect(db.eventExtra.create({ data: { tenantId: A, name: "Unidad mala", priceCents: 1, unit: "POR_DIA" } })).rejects.toThrow();
    // la base conserva el chequeo anterior: lo cobrado nunca supera el total
    await expect(db.$executeRaw`UPDATE "Reservation" SET "advancePaidCents" = "totalAmountCents" + 1 WHERE "id" = ${id}`).rejects.toThrow();
  });
});
