import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { configSchema, saveConfig, type Fetch } from "@/lib/whatsapp/service";
import { runSlot, runTimeAlerts } from "@/lib/automations/run";
import { notifyEntryExit } from "@/lib/automations/events";
import { claim, loadRules, saveRule, STALE_CLAIM_MS } from "@/lib/automations/store";
import { defaultParams, type RuleKey } from "@/lib/automations/rules";
import { GET as morningRoute } from "@/app/api/cron/automations/morning/route";
import { GET as eveningRoute } from "@/app/api/cron/automations/evening/route";
import { GET as alertsRoute } from "@/app/api/cron/time-alerts/route";

// Fase 5. Contra la base de pruebas (RUN_REMOTE_TESTS=1). Meta y Resend = dobles de prueba inyectados: NO se envía nada real.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__au_${Date.now()}`;
const ALL = ["PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS", "MARKETING", "RESERVATIONS", "REPORTS", "WHATSAPP", "AUTOMATIONS"];
const MONDAY_MORNING = new Date("2026-12-14T13:00:00Z");   // lunes 08:00 en Lima
const MONDAY_EVENING = new Date("2026-12-14T22:00:00Z");   // lunes 17:00 en Lima
const TUESDAY_MORNING = new Date("2026-12-15T13:00:00Z");
const TODAY = "2026-12-14";
const PH = { g1: "987000001", g2: "987000002", g3: "", internal: "955000009", bPhone: "986000001" };
const wa = (p: string) => `51${p}`;

type Sent = { to: string; template?: { name: string; components: { parameters: { text: string }[] }[] }; text?: string };
let planId = "", A = "", B = "", C = "", D = "", owner = "";
let k1 = "", k2 = "", k3 = "", k4 = "", g1 = "", g2 = "", g3 = "", kB = "", sessionId = "", rateId = "";

function meta(opts: { failNext?: number } = {}) {
  const sent: Sent[] = [];
  let fails = opts.failNext ?? 0, n = 0;
  const impl = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/messages")) {
      if (fails > 0) { fails--; return new Response(JSON.stringify({ error: { message: "boom", code: 131000 } }), { status: 500 }); }
      const b = JSON.parse(String(init!.body)); sent.push({ to: b.to, template: b.template, text: b.text?.body });
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${tag}.${++n}.${Math.random().toString(36).slice(2, 8)}` }] }));
    }
    return new Response("{}");
  }) as unknown as Fetch;
  return { impl, sent };
}
const vars = (s: Sent) => s.template?.components[0]!.parameters.map((p) => p.text) ?? [];
const rule = (tenantId: string, key: RuleKey, over: { enabled?: boolean; templateName?: string | null; params?: Record<string, boolean | number | string> } = {}) =>
  saveRule(tenantId, owner, key, { enabled: over.enabled ?? true, templateName: over.templateName === undefined ? `tpl_${key.toLowerCase()}` : over.templateName, params: { ...defaultParams(key), ...(over.params ?? {}) } });
const clearRuns = () => db.automationRun.deleteMany({ where: { tenantId: { in: [A, B, C, D] } } });
const off = async () => { await db.automationRule.updateMany({ where: { tenantId: { in: [A, B, C, D] } }, data: { enabled: false } }); };
const emailImpl = () => { const mails: { to: string[]; subject: string; text: string }[] = []; const impl = (async (_u: string, init: { body: string }) => { mails.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; }) as never; return { impl, mails }; };

run("Fase 5: automatizaciones (base de pruebas)", () => {
  beforeAll(async () => {
    process.env.AUTH_SECRET ??= "s".repeat(48);
    process.env.CRON_SECRET = "c".repeat(32);
    process.env.RESEND_API_KEY = "re_test_dummy"; process.env.EMAIL_FROM = "PequesSaaS <no-responder@example.test>";
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    const mk = async (suffix: string, modules: string[], suspended = false) => (await db.tenant.create({ data: { name: `${tag}-${suffix}`, businessType: "t", planId, modules, ...(suspended ? { status: "SUSPENDED" as const, suspendedAt: new Date(), suspendedReason: "prueba", suspensionSource: "ADMIN" as const } : {}) } })).id;
    A = await mk("A", ALL); B = await mk("B", ALL); C = await mk("C", ["PLAYGROUND", "DAYCARE", "WHATSAPP"]); D = await mk("D", ALL, true);
    owner = (await db.user.create({ data: { email: `${tag}-owner@example.test`, name: "Dueña", role: "OWNER", tenantId: A, passwordHash: "x" } })).id;
    await db.user.create({ data: { email: `${tag}-admin@example.test`, name: "Admin", role: "ADMIN", tenantId: A, passwordHash: "x" } });
    let i = 0;
    for (const t of [A, B, C, D]) {
      await saveConfig(t, owner, configSchema.parse({ phoneNumberId: `${Date.now()}${++i}`, wabaId: `${Date.now()}9${i}`, accessToken: "EAA" + "x".repeat(40), appSecret: "a".repeat(32), ownerAlertPhone: PH.internal }));
      await db.whatsAppConfig.update({ where: { tenantId: t }, data: { enabled: true, lastTestOk: true } });
    }
    const guardian = (n: string, phone: string, consent: boolean, t = A) => db.guardian.create({ data: { tenantId: t, fullName: n, dni: `7${Math.floor(Math.random() * 1e7)}`, phone: phone || null, phoneDigits: phone || null, marketingConsent: consent, marketingConsentAt: consent ? new Date() : null } }).then((g) => g.id);
    g1 = await guardian("María Pérez", PH.g1, true); g2 = await guardian("Juan Soto", PH.g2, false); g3 = await guardian("Sin Teléfono", PH.g3, true);
    const child = (n: string, birth?: string, t = A) => db.child.create({ data: { tenantId: t, fullName: n, birthDate: birth ? new Date(`${birth}T00:00:00Z`) : null } }).then((c) => c.id);
    k1 = await child("Luis Pérez Soto", "2021-06-01"); k2 = await child("Ana Cumple", "2020-12-14"); k3 = await child("Beto Cumple", "2019-12-14"); k4 = await child("Cami Ausente");
    for (const [c, g] of [[k1, g1], [k1, g2], [k1, g3], [k2, g1], [k3, g2], [k4, g1]] as const) await db.childGuardian.create({ data: { tenantId: A, childId: c, guardianId: g, canPickup: true } });
    // Establecimiento B (otro tenant): sus datos no deben recibir avisos del tenant A y viceversa
    const gB = await guardian("Madre de B", PH.bPhone, true, B); kB = await child("Niño B", "2020-12-14", B);
    await db.childGuardian.create({ data: { tenantId: B, childId: kB, guardianId: gB, canPickup: true } });

    // Guardería (A): matrícula, asistencia, registros, incidencia y mensualidades
    const enr = await db.enrollment.create({ data: { tenantId: A, childId: k1, schoolYear: 2026, startDate: "2026-03-01", monthlyFeeCents: 45000, createdById: owner } });
    const enr4 = await db.enrollment.create({ data: { tenantId: A, childId: k4, schoolYear: 2026, startDate: "2026-03-01", createdById: owner } });
    await db.daycareAttendance.create({ data: { tenantId: A, childId: k1, enrollmentId: enr.id, date: TODAY, status: "PRESENT", checkInAt: new Date("2026-12-14T13:05:00Z") } });
    await db.daycareAttendance.create({ data: { tenantId: A, childId: k4, enrollmentId: enr4.id, date: TODAY, status: "ABSENT" } });
    const log = (kind: "MEAL" | "NAP" | "DIAPER" | "MOOD" | "NOTE", at: string, extra: object = {}) => db.daycareLog.create({ data: { tenantId: A, childId: k1, date: TODAY, kind, occurredAt: new Date(at), recordedById: owner, ...extra } });
    await log("MEAL", "2026-12-14T14:00:00Z", { subtype: "LUNCH", level: "ALL" }); await log("MEAL", "2026-12-14T17:00:00Z", { subtype: "SNACK", level: "HALF" });
    await log("NAP", "2026-12-14T18:00:00Z", { endedAt: new Date("2026-12-14T18:50:00Z") }); await log("DIAPER", "2026-12-14T19:00:00Z", { subtype: "WET" });
    await log("MOOD", "2026-12-14T20:00:00Z", { subtype: "HAPPY" });
    await log("NOTE", "2026-12-14T20:10:00Z", { notes: "ALERGIA-SECRETA-NO-ENVIAR", visibleToParents: false });
    await log("MEAL", "2026-12-14T20:20:00Z", { subtype: "SNACK", level: "ALL", visibleToParents: false });   // no visible: no cuenta
    await db.daycareIncident.create({ data: { tenantId: A, childId: k1, date: TODAY, type: "FALL", description: "DETALLE-INCIDENCIA-NO-ENVIAR", reportedById: owner } });
    const inv = (period: string, dueDate: string, status: "PENDING" | "PAID" = "PENDING") => db.daycareInvoice.create({ data: { tenantId: A, enrollmentId: enr.id, childId: k1, period, amountCents: 45000, dueDate, status } });
    await inv("2026-12", "2026-12-17"); await inv("2026-11", TODAY); await inv("2026-10", "2026-12-11"); await inv("2026-09", TODAY, "PAID"); await inv("2026-08", "2026-12-20");

    // Reservas completadas ayer (A)
    const resv = (over: object) => db.reservation.create({ data: { tenantId: A, serviceType: "CUMPLEANOS", contactName: "Contacto", date: "2026-12-13", startTime: "15:00", endTime: "18:00", attendees: 10, totalAmountCents: 50000, createdById: owner, status: "COMPLETED", ...over } }).then((r) => r.id);
    await resv({ childId: k1 }); await resv({ contactPhone: `+51 ${PH.g1.slice(0, 3)} ${PH.g1.slice(3, 6)} ${PH.g1.slice(6)}` }); await resv({ status: "PENDING", childId: k1 }); await resv({ date: "2026-12-12", childId: k1 });

    // Ludoteca (A): sesión abierta a la que le faltan 4 minutos el lunes 08:00 (Lima)
    rateId = (await db.playgroundRate.create({ data: { tenantId: A, name: "30 min", minutes: 30, priceCents: 1000, extraMinuteCents: 40 } })).id;
    sessionId = (await db.playgroundSession.create({ data: { tenantId: A, childId: k1, rateId, braceletCode: "77", checkInAt: new Date(MONDAY_MORNING.getTime() - 26 * 60_000), contractedMinutes: 30, basePriceCents: 1000, extraMinuteCents: 40, checkedInById: owner } })).id;
  }, 240000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B, C, D] } } };
    for (const m of ["automationRun", "automationRule", "whatsAppOrphanStatus", "whatsAppMessage", "whatsAppConversation", "whatsAppConfig", "daycareLog", "daycareIncident", "daycareAttendance", "daycareInvoice", "enrollment", "reservation", "playgroundSession", "playgroundRate", "childGuardian", "guardian", "child", "auditLog", "user"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.tenant.deleteMany({ where: { id: { in: [A, B, C, D] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 240000);

  it("todas las reglas nacen APAGADAS: aunque haya datos que avisar, no se envía nada", async () => {
    expect(await loadRules(A)).toEqual(new Map());
    const m = meta();
    const r = await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m.impl });
    const e = await runSlot("evening", { now: MONDAY_EVENING, fetchImpl: m.impl });
    expect(m.sent).toHaveLength(0);
    expect(r.results.filter((x) => [A, B].includes(x.tenantId))).toEqual([]);
    expect(e.results.filter((x) => [A, B].includes(x.tenantId))).toEqual([]);
  });

  it("mensualidad: avisa 3 días antes, el día y 3 días después a los apoderados con teléfono (máx. 2), sin la pagada ni las lejanas; es idempotente", async () => {
    await rule(A, "TUITION_REMINDER");
    const m = meta();
    const r = await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m.impl });
    expect(m.sent).toHaveLength(6);                                                       // 3 mensualidades × 2 apoderados con teléfono (g3 no tiene)
    expect(new Set(m.sent.map((s) => s.to))).toEqual(new Set([wa(PH.g1), wa(PH.g2)]));
    const count = (t: string) => m.sent.filter((s) => vars(s)[5] === t).length;
    expect([count("vence en 3 días"), count("vence hoy"), count("venció hace 3 días")]).toEqual([2, 2, 2]);
    expect(vars(m.sent[0]!).slice(0, 5)).toEqual([expect.any(String), "Luis", expect.stringMatching(/de 2026$/), "S/ 450.00", expect.stringMatching(/^\d\d\/12\/2026$/)]);
    expect(m.sent[0]!.template!.name).toBe("tpl_tuition_reminder");
    expect(r.results.find((x) => x.tenantId === A && x.rule === "TUITION_REMINDER")!.summary).toMatch(/^Enviados 6, ya enviados 0/);
    // repetir el cron (o invocarlo a mano) no duplica
    const again = meta();
    const r2 = await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: again.impl });
    expect(again.sent).toHaveLength(0);
    expect(r2.results.find((x) => x.tenantId === A && x.rule === "TUITION_REMINDER")!.summary).toMatch(/^Enviados 0, ya enviados 6/);
    // «Última ejecución» queda registrada para la pantalla
    expect((await loadRules(A)).get("TUITION_REMINDER")!.lastSummary).toMatch(/ya enviados 6/);
  });

  it("cumpleaños y encuesta son comerciales: solo con consentimiento vigente; la encuesta encuentra al apoderado por el menor o por el teléfono", async () => {
    await rule(A, "BIRTHDAY_GREETING"); await rule(A, "POST_EVENT_SURVEY", { params: { surveyUrl: "https://forms.example.test/encuesta" } });
    const m = meta();
    const r = await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m.impl });
    const bday = m.sent.filter((s) => s.template!.name === "tpl_birthday_greeting"), survey = m.sent.filter((s) => s.template!.name === "tpl_post_event_survey");
    expect(bday).toHaveLength(1);                                                         // k2 → g1 (consiente); k3 → g2 (sin consentimiento) se omite
    expect(vars(bday[0]!)).toEqual(["María", "Ana", `${tag}-A`]);
    expect(survey).toHaveLength(2);                                                       // reserva con menor k1 → solo g1 (g2 no consiente) + reserva por teléfono → g1
    expect(survey.every((s) => s.to === wa(PH.g1))).toBe(true);
    expect(vars(survey[0]!)[3]).toBe("https://forms.example.test/encuesta");
    expect(vars(survey[0]!)[1]).toBe("Cumpleaños");
    const sum = (k: RuleKey) => r.results.find((x) => x.tenantId === A && x.rule === k)!.summary;
    expect(sum("BIRTHDAY_GREETING")).toMatch(/omitidos 1/); expect(sum("BIRTHDAY_GREETING")).toMatch(/Sin apoderado con consentimiento y teléfono/);
    // revocar el consentimiento detiene los próximos
    await db.guardian.update({ where: { id: g1 }, data: { marketingRevokedAt: new Date() } });
    await clearRuns();
    const m2 = meta();
    await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m2.impl });
    expect(m2.sent.filter((s) => s.template!.name !== "tpl_tuition_reminder")).toHaveLength(0);
    await db.guardian.update({ where: { id: g1 }, data: { marketingRevokedAt: null } });
  });

  it("reporte semanal: los lunes, al correo del propietario (solo OWNER), una vez; martes no corre; sin datos de menores", async () => {
    await rule(A, "WEEKLY_OWNER_REPORT", { templateName: null });
    const mail = emailImpl();
    const m = meta();
    await runSlot("morning", { now: TUESDAY_MORNING, fetchImpl: m.impl, emailFetch: mail.impl });
    expect(mail.mails).toHaveLength(0);
    const r = await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m.impl, emailFetch: mail.impl });
    expect(mail.mails).toHaveLength(1);
    expect(mail.mails[0]!.to).toEqual([`${tag}-owner@example.test`]);                      // el ADMIN no lo recibe
    expect(mail.mails[0]!.subject).toBe(`Resumen semanal de ${tag}-A (07/12/2026 al 13/12/2026)`);
    expect(mail.mails[0]!.text).not.toMatch(/Luis|Ana|Beto|Cami|ALERGIA|INCIDENCIA/);
    expect(r.results.find((x) => x.tenantId === A && x.rule === "WEEKLY_OWNER_REPORT")!.summary).toMatch(/^Enviados 1/);
    await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m.impl, emailFetch: mail.impl });
    expect(mail.mails).toHaveLength(1);                                                    // idempotente
  });

  it("reporte diario: por la tarde, solo menores presentes con registros visibles; no filtra notas ocultas ni el detalle de incidencias", async () => {
    await rule(A, "DAILY_PARENT_REPORT");
    const m = meta();
    await runSlot("evening", { now: MONDAY_EVENING, fetchImpl: m.impl });
    expect(m.sent).toHaveLength(2);                                                        // k1 presente → g1 y g2; k4 ausente no
    const v = vars(m.sent[0]!);
    expect(v[1]).toBe("Luis");
    expect(v[2]).toBe("comidas 2, siestas 1 (50 min), pañales 1, ánimo: feliz, incidencias 1 (detalle en el portal)");
    expect(JSON.stringify(m.sent)).not.toMatch(/ALERGIA|DETALLE-INCIDENCIA/);
    const again = meta();
    await runSlot("evening", { now: MONDAY_EVENING, fetchImpl: again.impl });
    expect(again.sent).toHaveLength(0);
  });

  it("alerta de tiempo: al apoderado con plantilla; una vez por sesión y tiempo contratado; ampliar el tiempo vuelve a permitirla", async () => {
    await rule(A, "TIME_ALERT");
    const m = meta();
    const r = await runTimeAlerts({ now: MONDAY_MORNING, fetchImpl: m.impl });
    expect(m.sent).toHaveLength(2);                                                        // faltan 4 min → g1 y g2
    expect(new Set(m.sent.map((s) => s.to))).toEqual(new Set([wa(PH.g1), wa(PH.g2)]));
    expect(vars(m.sent[0]!).slice(1)).toEqual(["Luis", "4", "77", `${tag}-A`]);
    expect(r.results.find((x) => x.tenantId === A)!.summary).toMatch(/^Enviados 2/);
    const again = meta();
    await runTimeAlerts({ now: new Date(MONDAY_MORNING.getTime() + 60_000), fetchImpl: again.impl });
    expect(again.sent).toHaveLength(0);                                                    // ya avisó
    // amplían 30 min: ya no corresponde avisar…
    await db.playgroundSession.update({ where: { id: sessionId }, data: { contractedMinutes: 60 } });
    const none = meta();
    await runTimeAlerts({ now: new Date(MONDAY_MORNING.getTime() + 120_000), fetchImpl: none.impl });
    expect(none.sent).toHaveLength(0);
    // …hasta que vuelven a faltar 5 minutos del nuevo final: avisa otra vez
    const later = meta();
    await runTimeAlerts({ now: new Date(MONDAY_MORNING.getTime() + 30 * 60_000), fetchImpl: later.impl });
    expect(later.sent).toHaveLength(2);
    await db.playgroundSession.update({ where: { id: sessionId }, data: { contractedMinutes: 30 } });
  });

  it("alerta de tiempo INTERNA: va solo al teléfono del equipo (el indicado, o el del propietario en WhatsApp) y no a los apoderados", async () => {
    await clearRuns();
    await rule(A, "TIME_ALERT", { params: { recipient: "INTERNAL", internalPhone: "955 000 111" } });
    const m = meta();
    await runTimeAlerts({ now: MONDAY_MORNING, fetchImpl: m.impl });
    expect(m.sent.map((s) => s.to)).toEqual([wa("955000111")]);
    expect(vars(m.sent[0]!)[0]).toBe("equipo");
    await clearRuns();
    await rule(A, "TIME_ALERT", { params: { recipient: "INTERNAL", internalPhone: "" } });
    const m2 = meta();
    await runTimeAlerts({ now: MONDAY_MORNING, fetchImpl: m2.impl });
    expect(m2.sent.map((s) => s.to)).toEqual([wa(PH.internal)]);                           // teléfono del propietario en la configuración de WhatsApp
    await rule(A, "TIME_ALERT", { enabled: false });
  });

  it("aviso de ingreso y salida: al ocurrir, idempotente por hecho, respetando los interruptores de ingreso/salida", async () => {
    await rule(A, "ENTRY_EXIT_NOTICE");
    const m = meta();
    const ev = (kind: "ENTRY" | "EXIT", refId: string, source: "PLAYGROUND" | "DAYCARE" = "PLAYGROUND") => notifyEntryExit({ tenantId: A, childId: k1, kind, source, refId, at: new Date("2026-12-14T13:05:00Z"), fetchImpl: m.impl });
    expect(await ev("ENTRY", "s-1")).toEqual({ sent: 2 });
    expect(vars(m.sent[0]!)).toEqual(["María", "Luis", "ingresó", "08:05", `${tag}-A`]);
    expect(await ev("ENTRY", "s-1")).toEqual({ sent: 0 });                                 // mismo hecho: no repite
    expect(await ev("EXIT", "s-1")).toEqual({ sent: 2 });                                  // salida del mismo hecho: otro aviso
    expect(vars(m.sent.at(-1)!)[2]).toBe("salió");
    await rule(A, "ENTRY_EXIT_NOTICE", { params: { onEntry: false, onExit: true } });
    expect(await ev("ENTRY", "s-2")).toEqual({ sent: 0 });
    expect(await ev("EXIT", "s-2")).toEqual({ sent: 2 });
    await rule(A, "ENTRY_EXIT_NOTICE", { enabled: false });
    expect(await ev("EXIT", "s-3")).toEqual({ sent: 0 });
    // el módulo de la fuente debe estar contratado
    await rule(C, "ENTRY_EXIT_NOTICE");
    expect(await notifyEntryExit({ tenantId: C, childId: k1, kind: "ENTRY", source: "PLAYGROUND", refId: "x", fetchImpl: m.impl })).toEqual({ sent: 0 });   // C no tiene Automatizaciones
  });

  it("sin plantilla ni ventana de 24 h el aviso se OMITE con su motivo (no se simula ni se fuerza texto libre)", async () => {
    await clearRuns();
    await rule(A, "DAILY_PARENT_REPORT", { templateName: null });
    const m = meta();
    const r = await runSlot("evening", { now: MONDAY_EVENING, fetchImpl: m.impl });
    expect(m.sent).toHaveLength(0);
    expect(r.results.find((x) => x.tenantId === A)!.summary).toMatch(/omitidos 2.*ventana de 24 h/);
    expect(await db.automationRun.count({ where: { tenantId: A, ruleKey: "DAILY_PARENT_REPORT" } })).toBe(0);   // y no deja reclamos: podrá enviarse al configurar la plantilla
    await rule(A, "DAILY_PARENT_REPORT");
  });

  it("un fallo de Meta libera el reclamo y se reintenta; un reclamo a medias se retoma pasado un tiempo", async () => {
    await clearRuns();
    const bad = meta({ failNext: 2 });
    const r = await runSlot("evening", { now: MONDAY_EVENING, fetchImpl: bad.impl });
    expect(bad.sent).toHaveLength(0);
    expect(r.results.find((x) => x.tenantId === A)!.summary).toMatch(/fallidos 2/);
    expect(await db.automationRun.count({ where: { tenantId: A, ruleKey: "DAILY_PARENT_REPORT" } })).toBe(0);
    const ok = meta();
    await runSlot("evening", { now: MONDAY_EVENING, fetchImpl: ok.impl });
    expect(ok.sent).toHaveLength(2);
    // reclamo a medias
    expect(await claim(A, "BIRTHDAY_GREETING", "stale-key")).toBe(true);
    expect(await claim(A, "BIRTHDAY_GREETING", "stale-key")).toBe(false);
    await db.automationRun.updateMany({ where: { tenantId: A, targetKey: "stale-key" }, data: { createdAt: new Date(Date.now() - STALE_CLAIM_MS - 60_000) } });
    expect(await claim(A, "BIRTHDAY_GREETING", "stale-key")).toBe(true);
  });

  it("aislamiento y módulos: B recibe solo lo suyo; C (sin Automatizaciones) y D (suspendido) no reciben nada aunque tengan la regla encendida", async () => {
    await clearRuns(); await off();
    await rule(A, "BIRTHDAY_GREETING"); await rule(B, "BIRTHDAY_GREETING");
    await rule(C, "BIRTHDAY_GREETING"); await rule(D, "BIRTHDAY_GREETING");               // C: sin módulo; D: suspendido
    const m = meta();
    await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m.impl });
    expect(m.sent.map((s) => s.to).sort()).toEqual([wa(PH.bPhone), wa(PH.g1)].sort());     // A → madre de k2; B → su propia madre
    const rows = await db.whatsAppMessage.findMany({ where: { tenantId: { in: [C, D] } } });
    expect(rows).toHaveLength(0);
    const aRows = await db.whatsAppMessage.findMany({ where: { tenantId: A, purpose: "AUTO_BIRTHDAY_GREETING" }, include: { conversation: true } });
    expect(aRows.every((r) => r.conversation.waId === wa(PH.g1))).toBe(true);
    expect(await db.automationRun.count({ where: { tenantId: { in: [C, D] } } })).toBe(0);
  });

  it("WhatsApp inactivo: se omite toda la regla con un solo motivo", async () => {
    await clearRuns(); await off();
    await rule(B, "BIRTHDAY_GREETING");
    await db.whatsAppConfig.update({ where: { tenantId: B }, data: { enabled: false } });
    const m = meta();
    const r = await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m.impl });
    expect(m.sent).toHaveLength(0);
    expect(r.results.find((x) => x.tenantId === B)!.summary).toMatch(/omitidos 1.*WhatsApp no está configurado o activo/);
    await db.whatsAppConfig.update({ where: { tenantId: B }, data: { enabled: true } });
  });

  it("presupuesto de tiempo: si se agota, lo pendiente se informa y nada se pierde ni se duplica; y se depuran reclamos de más de 60 días", async () => {
    await clearRuns(); await off();
    await rule(A, "BIRTHDAY_GREETING");
    await db.automationRun.create({ data: { tenantId: A, ruleKey: "BIRTHDAY_GREETING", targetKey: "viejo", status: "SENT", createdAt: new Date("2026-09-01T00:00:00Z") } });
    const m = meta();
    const r = await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: m.impl, budgetMs: 0 });
    expect(m.sent).toHaveLength(0);
    expect(r.results.find((x) => x.tenantId === A)!.summary).toMatch(/^Pendiente/);
    expect(await db.automationRun.count({ where: { tenantId: A, targetKey: "viejo" } })).toBe(0);                    // depurado
    const ok = meta();
    await runSlot("morning", { now: MONDAY_MORNING, fetchImpl: ok.impl });
    expect(ok.sent).toHaveLength(1);
  });

  it("rutas de cron: sin CRON_SECRET 401; con secreto responden el resumen de su franja", async () => {
    const mk = (path: string, auth?: string) => new Request(`http://x${path}`, { headers: auth ? { authorization: auth } : {} });
    const ok = `Bearer ${process.env.CRON_SECRET}`;
    expect((await morningRoute(mk("/api/cron/automations/morning"))).status).toBe(401);
    expect((await eveningRoute(mk("/api/cron/automations/evening", "Bearer mal"))).status).toBe(401);
    expect((await alertsRoute(mk("/api/cron/time-alerts"))).status).toBe(401);
    await off();
    const m = await morningRoute(mk("/api/cron/automations/morning", ok)), e = await eveningRoute(mk("/api/cron/automations/evening", ok));
    expect(m.status).toBe(200); expect(e.status).toBe(200);
    expect(await m.json()).toMatchObject({ slot: "morning", results: expect.any(Array) });
    expect(await e.json()).toMatchObject({ slot: "evening", results: expect.any(Array) });
    expect((await alertsRoute(mk("/api/cron/time-alerts", ok))).status).toBe(200);
  });
});
