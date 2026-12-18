import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { configSchema, saveConfig, type Fetch } from "@/lib/whatsapp/service";
import { checkoutPlayground, openCashSession } from "@/lib/billing/service";
import { resolvePickup } from "@/lib/safety/pickup";
import { recordPickupEvent } from "@/lib/safety/events";
import { logDenied } from "@/lib/safety/denied";
import { notifyIncidentAlert, notifyPickupDenied } from "@/lib/automations/alerts";
import { IncidentError, editDescription, listIncidents, markParentNotified, saveDetail, sendParentNotice } from "@/lib/incidents/service";
import { saveRule } from "@/lib/automations/store";
import { defaultParams, type RuleKey } from "@/lib/automations/rules";

// Fase 6a. Contra la base de pruebas (RUN_REMOTE_TESTS=1). Meta = doble de pruebas inyectado: no se envía nada real.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__pk_${Date.now()}`;
const TODAY = "2026-12-14";
const MODS = ["PLAYGROUND", "DAYCARE", "WHATSAPP", "AUTOMATIONS"];
const OWNER_PHONE = "955000777";
let planId = "", A = "", B = "", owner = "", ownerB = "", kA = "", kB = "", gOk = "", gNo = "", gB = "", auth1 = "", auth2 = "", authExp = "", authToday = "", authRevoked = "", rateId = "";

type Sent = { to: string; template?: { name: string; components: { parameters: { text: string }[] }[] }; text?: string };
function meta() {
  const sent: Sent[] = []; let n = 0;
  const impl = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/messages")) { const b = JSON.parse(String(init!.body)); sent.push({ to: b.to, template: b.template, text: b.text?.body }); return new Response(JSON.stringify({ messages: [{ id: `wamid.${tag}.${++n}.${Math.random().toString(36).slice(2, 8)}` }] })); }
    return new Response("{}");
  }) as unknown as Fetch;
  return { impl, sent };
}
const rule = (tenantId: string, key: RuleKey, over: { enabled?: boolean; templateName?: string | null; params?: Record<string, boolean | number | string> } = {}) =>
  saveRule(tenantId, owner, key, { enabled: over.enabled ?? true, templateName: over.templateName === undefined ? `tpl_${key.toLowerCase()}` : over.templateName, params: { ...defaultParams(key), ...(over.params ?? {}) } });
const clearRules = async () => { await db.automationRule.deleteMany({ where: { tenantId: { in: [A, B] } } }); await db.automationRun.deleteMany({ where: { tenantId: { in: [A, B] } } }); };
const newSession = async (childId: string, bracelet: string, tenantId = A) => (await db.playgroundSession.create({ data: { tenantId, childId, rateId, braceletCode: bracelet, checkInAt: new Date(Date.now() - 10 * 60_000), contractedMinutes: 30, basePriceCents: 1000, extraMinuteCents: 40, checkedInById: owner } })).id;

run("Fase 6a: retiro e incidentes (base de pruebas)", () => {
  beforeAll(async () => {
    process.env.AUTH_SECRET ??= "s".repeat(48);
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: MODS } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: MODS } })).id;
    owner = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Dueña A", role: "OWNER", tenantId: A, passwordHash: "x" } })).id;
    ownerB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "Dueña B", role: "OWNER", tenantId: B, passwordHash: "x" } })).id;
    let i = 0;
    for (const [t, u] of [[A, owner], [B, ownerB]] as const) {
      await saveConfig(t, u, configSchema.parse({ phoneNumberId: `${Date.now()}${++i}`, wabaId: `${Date.now()}8${i}`, accessToken: "EAA" + "x".repeat(40), appSecret: "a".repeat(32), ownerAlertPhone: OWNER_PHONE }));
      await db.whatsAppConfig.update({ where: { tenantId: t }, data: { enabled: true, lastTestOk: true } });
    }
    const guardian = async (t: string, name: string, dni: string, phone: string) => (await db.guardian.create({ data: { tenantId: t, fullName: name, dni, phone, phoneDigits: phone } })).id;
    gOk = await guardian(A, "María Pérez", "40111222", "987100001"); gNo = await guardian(A, "Pedro Soto", "40111223", "987100002"); gB = await guardian(B, "Madre B", "40999000", "986100001");
    kA = (await db.child.create({ data: { tenantId: A, fullName: "Luis Pérez Soto" } })).id; kB = (await db.child.create({ data: { tenantId: B, fullName: "Niño de B" } })).id;
    await db.childGuardian.create({ data: { tenantId: A, childId: kA, guardianId: gOk, canPickup: true } });
    await db.childGuardian.create({ data: { tenantId: A, childId: kA, guardianId: gNo, canPickup: false } });
    await db.childGuardian.create({ data: { tenantId: B, childId: kB, guardianId: gB, canPickup: true } });
    const ap = async (name: string, dni: string | null, active = true) => (await db.authorizedPickup.create({ data: { tenantId: A, childId: kA, fullName: name, dni, isActive: active, createdById: owner } })).id;
    auth1 = await ap("Tía Rosa", "45678901"); auth2 = await ap("Vecina Ana", null); authExp = await ap("Primo Beto", "70000001"); authToday = await ap("Tío Hoy", "70000002"); authRevoked = await ap("Ex Pareja", "70000003", false);
    await db.authorizedPickupValidity.create({ data: { tenantId: A, authorizedPickupId: authExp, validUntil: "2026-12-13", updatedById: owner } });
    await db.authorizedPickupValidity.create({ data: { tenantId: A, authorizedPickupId: authToday, validUntil: TODAY, updatedById: owner } });
    rateId = (await db.playgroundRate.create({ data: { tenantId: A, name: "30 min", minutes: 30, priceCents: 1000, extraMinuteCents: 40 } })).id;
    await openCashSession(A, owner, 0);
  }, 240000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["automationRun", "automationRule", "incidentRevision", "incidentDetail", "pickupEvent", "authorizedPickupValidity", "whatsAppOrphanStatus", "whatsAppMessage", "whatsAppConversation", "whatsAppConfig", "saleRefund", "cashMovement", "salePayment", "saleArea", "saleItem", "sale", "accountLine", "account", "playgroundConsumption", "playgroundSession", "playgroundIncident", "daycareIncident", "playgroundRate", "cashRegisterSession", "authorizedPickup", "childGuardian", "guardian", "child", "auditLog", "user"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 240000);

  it("quién puede retirar: apoderado con permiso, persona autorizada ACTIVA y VIGENTE; nada de otros establecimientos", async () => {
    const r = (kind: "GUARDIAN" | "AUTHORIZED", id: string, child = kA, tenant = A) => resolvePickup(tenant, child, { kind, id }, TODAY);
    expect(await r("GUARDIAN", gOk)).toEqual({ kind: "GUARDIAN", refId: gOk, name: "María Pérez", dni: "40111222" });
    expect(await r("GUARDIAN", gNo)).toBeNull();                                           // vinculado pero sin permiso de recoger
    expect(await r("AUTHORIZED", auth1)).toMatchObject({ kind: "AUTHORIZED", name: "Tía Rosa", dni: "45678901" });
    expect(await r("AUTHORIZED", auth2)).toMatchObject({ name: "Vecina Ana", dni: null });
    expect(await r("AUTHORIZED", authExp)).toBeNull();                                      // venció ayer
    expect(await r("AUTHORIZED", authToday)).toMatchObject({ name: "Tío Hoy" });             // vence hoy: aún vale
    expect(await r("AUTHORIZED", authRevoked)).toBeNull();                                  // revocada
    expect(await resolvePickup(A, kA, { kind: "AUTHORIZED", id: authExp }, "2026-12-13")).toMatchObject({ name: "Primo Beto" });   // el día anterior sí valía
    expect(await r("GUARDIAN", gB)).toBeNull();                                             // apoderado de otro establecimiento
    expect(await r("GUARDIAN", gOk, kB, B)).toBeNull();                                     // menor y apoderado de tenants distintos
    expect(await r("AUTHORIZED", auth1, kB, B)).toBeNull();
  });

  it("la salida de ludoteca guarda la bitácora EN LA MISMA transacción; una salida fallida no deja registro", async () => {
    const s = await newSession(kA, "21");
    const out = await checkoutPlayground({ tenantId: A, userId: owner, sessionId: s, pay: { first: "EFECTIVO", firstAmountCents: null }, pickup: { kind: "AUTHORIZED", refId: auth1, name: "Tía Rosa", verification: "DNI_PARTIAL" } });
    expect(out.totalCents).toBe(1000);
    const ev = await db.pickupEvent.findMany({ where: { tenantId: A, refId: s } });
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ outcome: "RELEASED", source: "PLAYGROUND", childId: kA, personKind: "AUTHORIZED", personRefId: auth1, personName: "Tía Rosa", verification: "DNI_PARTIAL", recordedById: owner });
    await expect(checkoutPlayground({ tenantId: A, userId: owner, sessionId: s, pay: { first: "EFECTIVO", firstAmountCents: null }, pickup: { kind: "AUTHORIZED", refId: auth1, name: "Tía Rosa", verification: "DNI_PARTIAL" } })).rejects.toThrow(/cerrada/);
    expect(await db.pickupEvent.count({ where: { tenantId: A, refId: s } })).toBe(1);        // el segundo intento se revirtió completo
    const g = await newSession(kA, "22");
    await checkoutPlayground({ tenantId: A, userId: owner, sessionId: g, pay: { first: "EFECTIVO", firstAmountCents: null }, pickup: { kind: "GUARDIAN", refId: gOk, name: "María Pérez" } });
    expect((await db.pickupEvent.findFirstOrThrow({ where: { tenantId: A, refId: g } })).verification).toBe("NONE");
  });

  it("la bitácora es inmutable: no se puede modificar un evento (ni por SQL directo)", async () => {
    const id = await recordPickupEvent({ tenantId: A, childId: kA, source: "DAYCARE", refId: "att-1", outcome: "DENIED", personKind: "UNKNOWN", personName: "  Desconocido  ", note: "x".repeat(400), recordedById: owner });
    expect(id).toBeTruthy();
    const row = await db.pickupEvent.findFirstOrThrow({ where: { id: id! } });
    expect(row.personName).toBe("Desconocido"); expect(row.note).toHaveLength(300);
    await expect(db.$executeRaw`UPDATE "PickupEvent" SET "outcome" = 'RELEASED' WHERE "id" = ${id}`).rejects.toThrow(/inmutable/);
    await expect(db.pickupEvent.update({ where: { id: id! }, data: { note: "alterado" } })).rejects.toThrow();
    expect((await db.pickupEvent.findFirstOrThrow({ where: { id: id! } })).note).toHaveLength(300);                                          // sigue intacto
    await expect(db.$executeRaw`INSERT INTO "PickupEvent" ("id","tenantId","childId","source","refId","outcome","personKind","recordedById") VALUES ('x',${A},${kA},'OTRO','r','RELEASED','GUARDIAN','u')`).rejects.toThrow(/CHECK/i);
  });

  it("retiro denegado: queda en la bitácora y en la auditoría, y avisa al propietario SOLO con la regla encendida (sin repetir ni contar nada más)", async () => {
    await clearRules();
    const m = meta();
    const jobs: (() => Promise<unknown>)[] = [];
    const id = await logDenied({ tenantId: A, userId: owner, childId: kA, source: "PLAYGROUND", refId: "s-1", person: { kind: "AUTHORIZED", refId: auth1, name: "Tía Rosa" }, note: "El DNI no coincide con el registrado" }, (f) => jobs.push(f));
    expect(id).toBeTruthy();
    expect(await db.pickupEvent.findFirstOrThrow({ where: { id: id! } })).toMatchObject({ outcome: "DENIED", personKind: "AUTHORIZED", personName: "Tía Rosa", note: "El DNI no coincide con el registrado" });
    expect(await db.auditLog.count({ where: { tenantId: A, action: "pickup.denied", entityId: kA } })).toBeGreaterThan(0);
    expect(jobs).toHaveLength(1);
    expect(await notifyPickupDenied({ tenantId: A, eventId: id!, childId: kA, personName: "Tía Rosa", fetchImpl: m.impl })).toEqual({ sent: 0 });       // regla apagada por defecto
    await rule(A, "PICKUP_DENIED_ALERT");
    expect(await notifyPickupDenied({ tenantId: A, eventId: id!, childId: kA, personName: "Tía Rosa", at: new Date("2026-12-14T22:05:00Z"), fetchImpl: m.impl })).toEqual({ sent: 1 });
    expect(m.sent).toHaveLength(1);
    expect(m.sent[0]!.to).toBe(`51${OWNER_PHONE}`);                                          // al propietario, no a los apoderados
    expect(m.sent[0]!.template!.components[0]!.parameters.map((p) => p.text)).toEqual([`${tag}-A`, "Luis", "Tía Rosa", "17:05"]);
    expect(JSON.stringify(m.sent)).not.toMatch(/DNI no coincide/);                           // la nota no sale por WhatsApp
    expect(await notifyPickupDenied({ tenantId: A, eventId: id!, childId: kA, personName: "Tía Rosa", fetchImpl: m.impl })).toEqual({ sent: 0 });          // idempotente por evento
    expect(await notifyPickupDenied({ tenantId: B, eventId: id!, childId: kB, personName: "x", fetchImpl: m.impl })).toEqual({ sent: 0 });                  // B no tiene la regla
    // sin Automatizaciones contratadas no se avisa aunque la regla exista
    await db.tenant.update({ where: { id: A }, data: { modules: ["PLAYGROUND", "DAYCARE", "WHATSAPP"] } });
    await db.automationRun.deleteMany({ where: { tenantId: A } });
    expect(await notifyPickupDenied({ tenantId: A, eventId: id!, childId: kA, personName: "x", fetchImpl: m.impl })).toEqual({ sent: 0 });
    await db.tenant.update({ where: { id: A }, data: { modules: MODS } });
  });

  it("incidencias: lista unificada por establecimiento, gravedad y aviso al apoderado (quién y cuándo), sin mezclar tenants", async () => {
    await clearRules();
    const pi = (await db.playgroundIncident.create({ data: { tenantId: A, childId: kA, type: "FALL", description: "se cayó del tobogán", reportedById: owner } })).id;
    const di = (await db.daycareIncident.create({ data: { tenantId: A, childId: kA, date: TODAY, type: "HEALTH", description: "fiebre al mediodía", reportedById: owner } })).id;
    const bi = (await db.playgroundIncident.create({ data: { tenantId: B, childId: kB, type: "OTHER", description: "incidencia de B", reportedById: ownerB } })).id;
    let rows = await listIncidents(A, ["PLAYGROUND", "DAYCARE"]);
    expect(rows.map((r) => r.id).sort()).toEqual([pi, di].sort());                           // la de B no aparece
    expect(rows.every((r) => r.severity === "LOW" && !r.notifiedAt && r.childName === "Luis Pérez Soto")).toBe(true);
    expect((await listIncidents(A, ["DAYCARE"])).map((r) => r.id)).toEqual([di]);            // solo el tipo pedido (la página lo limita por permiso y módulo)
    expect((await listIncidents(B, ["PLAYGROUND", "DAYCARE"])).map((r) => r.id)).toEqual([bi]);
    expect(await saveDetail(A, owner, "PLAYGROUND", pi, { severity: "HIGH", followUp: "  llamar al pediatra  " })).toBe(true);
    rows = await listIncidents(A, ["PLAYGROUND", "DAYCARE"], { severity: "HIGH" });
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ id: pi, severity: "HIGH", followUp: "llamar al pediatra" });
    expect((await listIncidents(A, ["PLAYGROUND", "DAYCARE"], { pendingNotice: true })).map((r) => r.id).sort()).toEqual([pi, di].sort());
    await markParentNotified(A, owner, "DAYCARE", di);
    const d = await db.daycareIncident.findFirstOrThrow({ where: { id: di } });
    expect(d.parentNotified).toBe(true);                                                     // el portal ya lee esta casilla
    expect((await listIncidents(A, ["PLAYGROUND", "DAYCARE"], { pendingNotice: true })).map((r) => r.id)).toEqual([pi]);
    const det = await db.incidentDetail.findFirstOrThrow({ where: { tenantId: A, kind: "DAYCARE", incidentId: di } });
    expect(det).toMatchObject({ parentNoticeMethod: "MANUAL", parentNotifiedById: owner }); expect(det.parentNotifiedAt).toBeInstanceOf(Date);
    // otro establecimiento no puede tocar ni ver la incidencia
    await expect(markParentNotified(B, ownerB, "PLAYGROUND", pi)).rejects.toThrow(IncidentError);
    await expect(editDescription(B, ownerB, "PLAYGROUND", pi, "intento de B")).rejects.toThrow(/no encontrada/);
    expect((await db.playgroundIncident.findFirstOrThrow({ where: { id: pi } })).description).toBe("se cayó del tobogán");
    await expect(db.incidentDetail.create({ data: { tenantId: A, kind: "OTRO", incidentId: pi } })).rejects.toThrow(/CHECK/i);
  });

  it("editar una incidencia conserva SIEMPRE la versión anterior; dos ediciones simultáneas no pierden ninguna; el historial no se altera", async () => {
    const id = (await db.playgroundIncident.create({ data: { tenantId: A, childId: kA, type: "BEHAVIOR", description: "versión 1", reportedById: owner } })).id;
    expect(await editDescription(A, owner, "PLAYGROUND", id, "versión 1")).toBe(false);          // sin cambios: no se crea historial
    expect(await editDescription(A, owner, "PLAYGROUND", id, "versión 2")).toBe(true);
    expect(await editDescription(A, owner, "PLAYGROUND", id, "versión 3")).toBe(true);
    const revs = await db.incidentRevision.findMany({ where: { tenantId: A, incidentId: id }, orderBy: { createdAt: "asc" } });
    expect(revs.map((r) => r.previousDescription)).toEqual(["versión 1", "versión 2"]);
    expect(revs.every((r) => r.editedById === owner)).toBe(true);
    const race = await Promise.allSettled([editDescription(A, owner, "PLAYGROUND", id, "carrera X"), editDescription(A, owner, "PLAYGROUND", id, "carrera Y")]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);                     // la segunda detecta el cambio y no pisa
    expect(await db.incidentRevision.count({ where: { tenantId: A, incidentId: id } })).toBe(3);                  // el intento perdedor se revirtió con su historial
    expect(["carrera X", "carrera Y"]).toContain((await db.playgroundIncident.findFirstOrThrow({ where: { id } })).description);
    await expect(db.incidentRevision.update({ where: { id: revs[0]!.id }, data: { previousDescription: "borrado" } })).rejects.toThrow();     // el disparador aborta (Prisma lo presenta como violación de restricción)
    expect((await db.incidentRevision.findFirstOrThrow({ where: { id: revs[0]!.id } })).previousDescription).toBe("versión 1");           // y el texto sigue intacto
    const row = (await listIncidents(A, ["PLAYGROUND"])).find((r) => r.id === id)!;
    expect(row.revisions).toBe(3);
  });

  it("aviso al apoderado por WhatsApp: exige la regla encendida, avisa a los apoderados con teléfono (máx. 2), no cuenta lo ocurrido y no se repite", async () => {
    await clearRules();
    const id = (await db.playgroundIncident.create({ data: { tenantId: A, childId: kA, type: "FALL", description: "DETALLE-QUE-NO-DEBE-SALIR", reportedById: owner } })).id;
    const m = meta();
    await expect(sendParentNotice(A, owner, "PLAYGROUND", id, m.impl)).rejects.toThrow(/no está habilitado/);        // apagada por defecto
    await rule(A, "INCIDENT_PARENT_NOTICE");
    const r = await sendParentNotice(A, owner, "PLAYGROUND", id, m.impl);
    expect(r).toEqual({ sent: 2, failure: undefined });                                      // los dos apoderados con teléfono (aunque uno no pueda recoger)
    expect(new Set(m.sent.map((s) => s.to))).toEqual(new Set(["51987100001", "51987100002"]));
    expect(JSON.stringify(m.sent)).not.toMatch(/DETALLE-QUE-NO-DEBE-SALIR/);
    expect(m.sent[0]!.template!.components[0]!.parameters.map((p) => p.text).slice(1)).toEqual(["Luis", "Caída", `${tag}-A`]);
    const det = await db.incidentDetail.findFirstOrThrow({ where: { tenantId: A, kind: "PLAYGROUND", incidentId: id } });
    expect(det).toMatchObject({ parentNoticeMethod: "WHATSAPP", parentNotifiedById: owner });
    const again = await sendParentNotice(A, owner, "PLAYGROUND", id, m.impl);
    expect(again.sent).toBe(0); expect(again.failure).toBeUndefined(); expect(m.sent).toHaveLength(2);                // idempotente
    await expect(sendParentNotice(B, ownerB, "PLAYGROUND", id, m.impl)).rejects.toThrow(/no encontrada/);             // otro establecimiento
    await db.whatsAppConfig.update({ where: { tenantId: A }, data: { enabled: false } });
    const id2 = (await db.playgroundIncident.create({ data: { tenantId: A, childId: kA, type: "OTHER", description: "otra", reportedById: owner } })).id;
    await expect(sendParentNotice(A, owner, "PLAYGROUND", id2, m.impl)).rejects.toThrow(/WhatsApp no está configurado/);
    await db.whatsAppConfig.update({ where: { tenantId: A }, data: { enabled: true } });
    // un menor sin apoderados con teléfono: se informa, no se simula
    const lonely = (await db.child.create({ data: { tenantId: A, fullName: "Sin Familia" } })).id;
    const id3 = (await db.playgroundIncident.create({ data: { tenantId: A, childId: lonely, type: "OTHER", description: "x", reportedById: owner } })).id;
    expect(await sendParentNotice(A, owner, "PLAYGROUND", id3, m.impl)).toMatchObject({ sent: 0, failure: expect.stringMatching(/apoderado con teléfono/) });
    expect((await db.incidentDetail.findFirst({ where: { tenantId: A, incidentId: id3 } }))?.parentNotifiedAt ?? null).toBeNull();      // no se marca como avisado
  });

  it("alerta de incidencia al propietario: solo desde la gravedad elegida (por omisión, solo grave) y sin el texto de la incidencia", async () => {
    await clearRules();
    const m = meta();
    const call = (sev: "LOW" | "MEDIUM" | "HIGH", incidentId: string) => notifyIncidentAlert({ tenantId: A, kind: "DAYCARE", incidentId, childId: kA, type: "ALLERGY", severity: sev, fetchImpl: m.impl });
    expect(await call("HIGH", "i-0")).toEqual({ sent: 0 });                                  // regla apagada
    await rule(A, "INCIDENT_ALERT");                                                          // minSeverity por omisión = HIGH
    expect(await call("MEDIUM", "i-1")).toEqual({ sent: 0 });
    expect(await call("LOW", "i-2")).toEqual({ sent: 0 });
    expect(await call("HIGH", "i-3")).toEqual({ sent: 1 });
    expect(m.sent[0]!.to).toBe(`51${OWNER_PHONE}`);
    expect(m.sent[0]!.template!.components[0]!.parameters.map((p) => p.text)).toEqual([`${tag}-A`, "Luis", "Alergia", "grave"]);
    expect(await call("HIGH", "i-3")).toEqual({ sent: 0 });                                  // idempotente
    await rule(A, "INCIDENT_ALERT", { params: { minSeverity: "MEDIUM" } });
    expect(await call("MEDIUM", "i-4")).toEqual({ sent: 1 });
    expect(await call("LOW", "i-5")).toEqual({ sent: 0 });
  });
});
