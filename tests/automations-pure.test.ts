import { describe, expect, it } from "vitest";
import { RULES, RULE_KEYS, daySummary, defaultParams, dmy, firstName, isBirthdayOn, isRuleKey, normalizeParams, normalizeTemplateName, paramsOf, periodLabel, ruleAvailable, ruleDef, rulesForSlot, timeAlertDue, tuitionSituation, tuitionTargets, weeklyWindow } from "@/lib/automations/rules";
import { birthdayMsg, dailyReportMsg, entryExitMsg, surveyMsg, timeAlertMsg, tuitionMsg, weeklyEmail } from "@/lib/automations/messages";
import { ROLE_PERMISSIONS, PERMISSION_MODULE, tenantCan } from "@/lib/rbac/permissions";
import { NAV_ITEMS, allowedItems } from "@/lib/nav";
import { readFileSync } from "node:fs";

describe("catálogo de reglas", () => {
  it("hay exactamente las 10 reglas (7 de la Fase 5 y 3 de la 6a), con clave única, y la restricción SQL de la migración vigente coincide", () => {
    expect([...RULE_KEYS].sort()).toEqual(["BIRTHDAY_GREETING", "DAILY_PARENT_REPORT", "ENTRY_EXIT_NOTICE", "INCIDENT_ALERT", "INCIDENT_PARENT_NOTICE", "PICKUP_DENIED_ALERT", "POST_EVENT_SURVEY", "TIME_ALERT", "TUITION_REMINDER", "WEEKLY_OWNER_REPORT"]);
    const sql = readFileSync("prisma/migrations/0022_pickup_incidents/migration.sql", "utf8");     // la 0022 reconstruye AutomationRule con TODAS las claves
    for (const k of RULE_KEYS) expect(sql, k).toContain(`'${k}'`);
    const sql21 = readFileSync("prisma/migrations/0021_automations/migration.sql", "utf8");
    for (const k of RULE_KEYS.filter((k) => !["PICKUP_DENIED_ALERT", "INCIDENT_ALERT", "INCIDENT_PARENT_NOTICE"].includes(k))) expect(sql21, k).toContain(`'${k}'`);
    expect(isRuleKey("NOPE")).toBe(false);
  });
  it("respeta Vercel Hobby: solo hay franjas diarias (mañana/tarde) y la alerta frecuente NO está en vercel.json", () => {
    expect(rulesForSlot("morning").map((r) => r.key).sort()).toEqual(["BIRTHDAY_GREETING", "POST_EVENT_SURVEY", "TUITION_REMINDER", "WEEKLY_OWNER_REPORT"]);
    expect(rulesForSlot("evening").map((r) => r.key)).toEqual(["DAILY_PARENT_REPORT"]);
    expect(ruleDef("TIME_ALERT").trigger).toBe("FREQUENT");
    expect(ruleDef("ENTRY_EXIT_NOTICE").trigger).toBe("EVENT");
    const hobby = JSON.parse(readFileSync("vercel.json", "utf8")).crons as { path: string; schedule: string }[];
    const pro = JSON.parse(readFileSync("vercel.pro.json", "utf8")).crons as { path: string; schedule: string }[];
    expect(hobby.length).toBeLessThanOrEqual(20);                                         // dentro del menor de los límites publicados por proyecto
    expect(hobby.some((c) => c.path.includes("time-alerts"))).toBe(false);
    for (const c of hobby) {                                                              // Hobby: nada más frecuente que una vez al día (minuto y hora fijos, sin * ni listas)
      const [m, h, dom, mon, dow] = c.schedule.split(" ");
      expect(/^\d+$/.test(m!) && /^\d+$/.test(h!), c.path).toBe(true);
      expect([dom, mon, dow]).toEqual(["*", "*", "*"]);
    }
    expect(hobby.map((c) => c.path)).toEqual(expect.arrayContaining(["/api/cron/automations/morning", "/api/cron/automations/evening"]));
    expect(pro.find((c) => c.path === "/api/cron/time-alerts")?.schedule).toBe("*/5 * * * *");
    for (const c of hobby) expect(pro.some((x) => x.path === c.path), c.path).toBe(true);
  });
  it("cada regla de WhatsApp declara sus variables de plantilla y dice con claridad quién la recibe", () => {
    for (const r of RULES) {
      expect(r.audience.length, r.key).toBeGreaterThan(20);
      expect(r.when.length, r.key).toBeGreaterThan(10);
      if (r.channel === "WHATSAPP") expect(r.templateVars.length, r.key).toBeGreaterThan(2);
    }
    expect(ruleDef("TIME_ALERT").params.find((p) => p.name === "recipient")).toMatchObject({ type: "select", default: "GUARDIAN" });
    expect(ruleDef("TIME_ALERT").audience).toMatch(/apoderado/i);
    expect(ruleDef("TIME_ALERT").audience).toMatch(/interno/i);
    expect(ruleDef("BIRTHDAY_GREETING").audience).toMatch(/consentimiento/i);            // comercial: exige consentimiento
    expect(ruleDef("POST_EVENT_SURVEY").audience).toMatch(/consentimiento/i);
  });
});

describe("módulos", () => {
  const mods = (...m: string[]) => m;
  it("sin Automatizaciones o sin WhatsApp no hay ninguna regla; con ellos, además hacen falta los módulos propios", () => {
    for (const r of RULES) expect(ruleAvailable(mods("PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS", "MARKETING", "RESERVATIONS", "REPORTS"), r), r.key).toBe(false);
    const full = mods("WHATSAPP", "AUTOMATIONS", "PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS", "MARKETING", "RESERVATIONS", "REPORTS");
    for (const r of RULES) expect(ruleAvailable(full, r), r.key).toBe(true);
    expect(ruleAvailable(mods("WHATSAPP", "AUTOMATIONS", "PLAYGROUND"), ruleDef("DAILY_PARENT_REPORT"))).toBe(false);   // sin Guardería
    expect(ruleAvailable(mods("WHATSAPP", "AUTOMATIONS", "PLAYGROUND"), ruleDef("TIME_ALERT"))).toBe(true);
    expect(ruleAvailable(mods("AUTOMATIONS", "PLAYGROUND"), ruleDef("TIME_ALERT"))).toBe(false);                          // Automatizaciones requiere WhatsApp
  });
  it("el permiso es solo del propietario y exige el módulo Automatizaciones; el enlace del menú exige la función", () => {
    expect(ROLE_PERMISSIONS.OWNER.has("automations:manage")).toBe(true);
    for (const r of ["ADMIN", "RECEPTION", "TEACHER", "SUPERADMIN"] as const) expect(ROLE_PERMISSIONS[r].has("automations:manage"), r).toBe(false);
    expect(PERMISSION_MODULE["automations:manage"]).toBe("AUTOMATIONS");
    expect(tenantCan("OWNER", ["WHATSAPP"], "automations:manage")).toBe(false);
    expect(tenantCan("OWNER", ["WHATSAPP", "AUTOMATIONS"], "automations:manage")).toBe(true);
    const f = { WHATSAPP: true, SUNAT: false, REPORTS: true, AUTOMATIONS: true };
    expect(allowedItems({ role: "OWNER", modules: ["WHATSAPP", "AUTOMATIONS"], features: f }).some((i) => i.href === "/settings/automations")).toBe(true);
    expect(allowedItems({ role: "OWNER", modules: ["WHATSAPP"], features: { ...f, AUTOMATIONS: false } }).some((i) => i.href === "/settings/automations")).toBe(false);
    expect(allowedItems({ role: "ADMIN", modules: ["WHATSAPP", "AUTOMATIONS"], features: f }).some((i) => i.href === "/settings/automations")).toBe(false);
    expect(NAV_ITEMS.filter((i) => i.href === "/settings/automations")).toHaveLength(1);
  });
});

describe("parámetros", () => {
  it("todas las reglas parten de valores válidos por omisión, y normalizeParams devuelve esos valores si no llega nada", () => {
    for (const k of RULE_KEYS) { const r = normalizeParams(k, null); expect(r.ok, k).toBe(true); expect(r.ok && r.params).toEqual(defaultParams(k)); }
    expect(defaultParams("TIME_ALERT")).toEqual({ recipient: "GUARDIAN", internalPhone: "", windowMinutes: 5 });
  });
  it("valida rangos, opciones, enlaces y teléfonos, y descarta lo que no es de la regla", () => {
    expect(normalizeParams("TUITION_REMINDER", { daysBefore: 99 }).ok).toBe(false);
    expect(normalizeParams("TUITION_REMINDER", { daysBefore: "2", onDue: false, overdueAfterDays: 0, basura: "x" })).toEqual({ ok: true, params: { daysBefore: 2, onDue: false, overdueAfterDays: 0 } });
    expect(normalizeParams("TIME_ALERT", { recipient: "TODOS" }).ok).toBe(false);
    expect(normalizeParams("TIME_ALERT", { recipient: "INTERNAL", internalPhone: "987 654 321", windowMinutes: 5 }).ok).toBe(true);
    expect(normalizeParams("TIME_ALERT", { recipient: "INTERNAL", internalPhone: "abc" }).ok).toBe(false);
    expect(normalizeParams("TIME_ALERT", { windowMinutes: 0 }).ok).toBe(false);
    expect(normalizeParams("POST_EVENT_SURVEY", { surveyUrl: "javascript:alert(1)" }).ok).toBe(false);
    expect(normalizeParams("POST_EVENT_SURVEY", { surveyUrl: "http://inseguro.test/x" }).ok).toBe(false);
    expect(normalizeParams("POST_EVENT_SURVEY", { surveyUrl: "https://forms.example.test/abc" }).ok).toBe(true);
    expect(normalizeParams("ENTRY_EXIT_NOTICE", { onEntry: false, onExit: true })).toEqual({ ok: true, params: { onEntry: false, onExit: true } });
  });
  it("datos guardados corruptos vuelven a los valores por omisión; la plantilla solo admite el formato de Meta", () => {
    expect(paramsOf("TIME_ALERT", "basura")).toEqual(defaultParams("TIME_ALERT"));
    expect(paramsOf("TIME_ALERT", { windowMinutes: 999 })).toEqual(defaultParams("TIME_ALERT"));
    expect(normalizeTemplateName("")).toEqual({ ok: true, name: null });
    expect(normalizeTemplateName(" aviso_ingreso_1 ")).toEqual({ ok: true, name: "aviso_ingreso_1" });
    expect(normalizeTemplateName("Aviso Ingreso").ok).toBe(false);
    expect(normalizeTemplateName("a'; DROP").ok).toBe(false);
  });
});

describe("ventanas de fechas (hora de Lima)", () => {
  it("el reporte semanal solo corre los lunes y cubre lunes a domingo anteriores", () => {
    expect(weeklyWindow("2026-12-14")).toEqual({ from: "2026-12-07", to: "2026-12-13" });   // lunes
    for (const d of ["2026-12-13", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]) expect(weeklyWindow(d), d).toBeNull();
    expect(weeklyWindow("2027-01-04")).toEqual({ from: "2026-12-28", to: "2027-01-03" });   // cruza el año
  });
  it("cumpleaños: coincide día y mes; el 29 de febrero se celebra el 28 en años no bisiestos", () => {
    expect(isBirthdayOn(new Date("2019-03-15T00:00:00Z"), "2026-03-15")).toBe(true);
    expect(isBirthdayOn(new Date("2019-03-15T00:00:00Z"), "2026-03-16")).toBe(false);
    expect(isBirthdayOn(new Date("2020-02-29T00:00:00Z"), "2027-02-28")).toBe(true);
    expect(isBirthdayOn(new Date("2020-02-29T00:00:00Z"), "2027-03-01")).toBe(false);
    expect(isBirthdayOn(new Date("2020-02-29T00:00:00Z"), "2028-02-29")).toBe(true);
    expect(isBirthdayOn(new Date("2020-02-29T00:00:00Z"), "2028-02-28")).toBe(false);
  });
  it("mensualidad: fechas objetivo según los parámetros y texto de la situación", () => {
    expect(tuitionTargets("2026-12-15", { daysBefore: 3, onDue: true, overdueAfterDays: 3 })).toEqual([
      { kind: "BEFORE", dueDate: "2026-12-18", offset: 3 }, { kind: "DUE", dueDate: "2026-12-15", offset: 0 }, { kind: "OVERDUE", dueDate: "2026-12-12", offset: 3 }]);
    expect(tuitionTargets("2026-12-15", { daysBefore: 0, onDue: false, overdueAfterDays: 0 })).toEqual([]);
    expect(tuitionSituation("BEFORE", 3)).toBe("vence en 3 días"); expect(tuitionSituation("BEFORE", 1)).toBe("vence en 1 día");
    expect(tuitionSituation("DUE", 0)).toBe("vence hoy"); expect(tuitionSituation("OVERDUE", 3)).toBe("venció hace 3 días");
    expect(periodLabel("2026-12")).toBe("diciembre de 2026"); expect(dmy("2026-12-05")).toBe("05/12/2026");
  });
  it("alerta de tiempo: solo entre «0 exclusivo» y la ventana; un tiempo ya excedido no avisa; ampliar vuelve a abrir la ventana", () => {
    const t0 = new Date("2026-12-14T15:00:00Z"), at = (min: number) => new Date(t0.getTime() + min * 60_000);
    const s = { checkInAt: t0, contractedMinutes: 30 };
    expect(timeAlertDue(s, at(10), 5).due).toBe(false);                                   // faltan 20
    expect(timeAlertDue(s, at(24), 5).due).toBe(false);                                   // faltan 6
    expect(timeAlertDue(s, at(25), 5)).toEqual({ due: true, minutesLeft: 5 });            // faltan 5
    expect(timeAlertDue(s, at(29.5), 5)).toEqual({ due: true, minutesLeft: 1 });
    expect(timeAlertDue(s, at(30), 5).due).toBe(false);                                   // justo vencida
    expect(timeAlertDue(s, at(40), 5).due).toBe(false);                                   // excedida
    expect(timeAlertDue({ ...s, contractedMinutes: 60 }, at(26), 5).due).toBe(false);     // ampliada a 60: ya no está en la ventana
    expect(timeAlertDue({ ...s, contractedMinutes: 60 }, at(56), 5).due).toBe(true);
    expect(timeAlertDue(s, at(20), 15).due).toBe(true);                                   // ventana configurable
  });
});

describe("mensajes: datos mínimos y una sola línea", () => {
  it("el reporte diario resume sin notas libres ni datos médicos y manda al portal el detalle de incidencias", () => {
    const t = (h: number) => new Date(Date.UTC(2026, 11, 14, h));
    const s = daySummary([
      { kind: "MEAL", occurredAt: t(13) }, { kind: "MEAL", occurredAt: t(17) }, { kind: "NAP", occurredAt: t(18), endedAt: new Date(t(18).getTime() + 45 * 60_000) },
      { kind: "DIAPER", occurredAt: t(19) }, { kind: "MOOD", subtype: "TIRED", occurredAt: t(15) }, { kind: "MOOD", subtype: "HAPPY", occurredAt: t(20) }, { kind: "NOTE", occurredAt: t(20) },
    ], 1);
    expect(s).toBe("comidas 2, siestas 1 (45 min), pañales 1, ánimo: feliz, incidencias 1 (detalle en el portal)");
    expect(s).not.toMatch(/[\r\n]/);
    expect(daySummary([], 0)).toBe("comidas 0, siestas 0, pañales 0");
  });
  it("las variables de plantilla salen en el orden documentado", () => {
    expect(entryExitMsg({ guardian: "Ana", child: "Luis", kind: "ENTRY", time: "08:05", tenant: "Peques" })).toEqual({ vars: ["Ana", "Luis", "ingresó", "08:05", "Peques"], text: "Hola Ana, Luis ingresó a Peques a las 08:05." });
    expect(entryExitMsg({ guardian: "Ana", child: "Luis", kind: "EXIT", time: "17:00", tenant: "Peques" }).text).toBe("Hola Ana, Luis salió de Peques a las 17:00.");
    expect(tuitionMsg({ guardian: "Ana", child: "Luis", period: "2026-12", amountCents: 45000, dueDate: "2026-12-15", kind: "BEFORE", offset: 3 }).vars).toEqual(["Ana", "Luis", "diciembre de 2026", "S/ 450.00", "15/12/2026", "vence en 3 días"]);
    expect(dailyReportMsg({ guardian: "Ana", child: "Luis", summary: "comidas 2", tenant: "Peques" }).vars).toHaveLength(4);
    expect(birthdayMsg({ guardian: "Ana", child: "Luis", tenant: "Peques" }).vars).toHaveLength(3);
    expect(surveyMsg({ contact: "Ana", service: "Cumpleaños", tenant: "Peques", url: "" }).vars[3]).toBe("responde a este mensaje");
    expect(surveyMsg({ contact: "Ana", service: "Cumpleaños", tenant: "Peques", url: "https://f.test/x" }).text).toContain("https://f.test/x");
    expect(timeAlertMsg({ recipient: "equipo", child: "Luis", minutes: 5, bracelet: "12", tenant: "Peques" }).vars).toEqual(["equipo", "Luis", "5", "12", "Peques"]);
    expect(firstName("María Fernanda Pérez")).toBe("María");
  });
  it("el correo semanal distingue ingresos, gastos y utilidad, escapa HTML y no incluye datos de menores", () => {
    const m = weeklyEmail({ tenant: "<b>Peques</b>", from: "2026-12-07", to: "2026-12-13", incomeCents: 123450, expensesCents: 20000, profitCents: 103450, salesCount: 12, receivableCents: 5000 });
    expect(m.subject).toBe("Resumen semanal de <b>Peques</b> (07/12/2026 al 13/12/2026)");
    expect(m.text).toContain("Ingresos: S/ 1234.50"); expect(m.text).toContain("Gastos: S/ 200.00"); expect(m.text).toContain("Utilidad: S/ 1034.50");
    expect(m.html).not.toContain("<b>Peques</b>"); expect(m.html).toContain("&lt;b&gt;Peques&lt;/b&gt;");
  });
});
