import { describe, expect, it } from "vitest";
import { MODULE_KEYS, EXPLICIT_MODULES } from "@/lib/plans/modules";
import { NAV_ITEMS, activeHref, allowedItems, bottomLinks, buildSections, homePath } from "@/lib/nav";
import { birthParts, dashboardPlan, limaDayBounds, upcomingBirthdays, whenLabel } from "@/lib/dashboard/pure";

const ALLM = MODULE_KEYS; // todos los módulos
const ALL = { WHATSAPP: true, SUNAT: true, REPORTS: true, AUTOMATIONS: true };
const NONE = { WHATSAPP: false, SUNAT: false, REPORTS: false, AUTOMATIONS: false };
const labels = (s: ReturnType<typeof buildSections>) => s.flatMap((x) => x.items.map((i) => i.label));

describe("navegación agrupada", () => {
  it("el propietario con todo ve las 4 secciones en orden", () => {
    const s = buildSections({ role: "OWNER", modules: ALLM, features: ALL });
    expect(s.map((x) => x.label)).toEqual(["Operación", "Finanzas", "Clientes", "Configuración"]);
  });
  it("sin el módulo Guardería desaparecen Guardería, Pizarra y Mensualidades", () => {
    const l = labels(buildSections({ role: "OWNER", modules: ALLM.filter((m) => !["DAYCARE", "TEACHER_BOARD", "SUBSCRIPTIONS"].includes(m)), features: ALL }));
    for (const x of ["Guardería", "Pizarra", "Mensualidades"]) expect(l).not.toContain(x);
    expect(l).toContain("Ludoteca");
  });
  it("sin WhatsApp/SUNAT/Reportes en el plan se ocultan sus enlaces", () => {
    const l = labels(buildSections({ role: "OWNER", modules: ["PLAYGROUND", "DAYCARE", "WHATSAPP", "SUNAT"], features: NONE }));
    for (const x of ["Bandeja WhatsApp", "WhatsApp", "Chatbot", "Facturación SUNAT", "Reportes"]) expect(l).not.toContain(x);
  });
  it("recepción no ve configuración de trabajadores ni de SUNAT; el docente solo lo operativo", () => {
    const rec = labels(buildSections({ role: "RECEPTION", modules: ALLM, features: ALL }));
    expect(rec).not.toContain("Trabajadores"); expect(rec).not.toContain("Facturación SUNAT"); expect(rec).toContain("Caja");
    const t = labels(buildSections({ role: "TEACHER", modules: ALLM, features: ALL }));
    expect(t).not.toContain("Caja"); expect(t).toContain("Pizarra"); expect(t).not.toContain("Trabajadores");
  });
  it("«Cuentas» (/playground/accounts) es su propio módulo (V2-16, requiere Ludoteca) y exige permiso de cobro, igual que la página", () => {
    const o = buildSections({ role: "OWNER", modules: ALLM, features: ALL });
    const ops = labels(o.filter((x) => x.key === "operacion"));
    expect(ops).toContain("Cuentas");
    expect(ops.indexOf("Cuentas")).toBe(ops.indexOf("Ludoteca") + 1);
    expect(labels(buildSections({ role: "OWNER", modules: ALLM.filter((m) => m !== "PLAYGROUND" && m !== "ACCOUNTS"), features: ALL }))).not.toContain("Cuentas");
    expect(labels(buildSections({ role: "OWNER", modules: [...ALLM.filter((m) => m !== "ACCOUNTS"), EXPLICIT_MODULES] as never, features: ALL }))).not.toContain("Cuentas");     // Ludoteca sin Cuentas
    expect(labels(buildSections({ role: "OWNER", modules: [...ALLM.filter((m) => m !== "ACCOUNTS"), EXPLICIT_MODULES] as never, features: ALL }))).toContain("Ludoteca");
    expect(labels(buildSections({ role: "TEACHER", modules: ALLM, features: ALL }))).not.toContain("Cuentas");
    expect(labels(buildSections({ role: "RECEPTION", modules: ALLM, features: ALL }))).toContain("Cuentas");
    expect(activeHref("/playground/accounts", NAV_ITEMS)).toBe("/playground/accounts");
    expect(activeHref("/playground/live", NAV_ITEMS)).toBe("/playground");
  });
  it("el SuperAdmin no hereda enlaces del panel de un establecimiento", () => {
    expect(allowedItems({ role: "SUPERADMIN", modules: ALLM, features: ALL })).toEqual([]);
  });
  it("no hay rutas ni etiquetas duplicadas", () => {
    expect(new Set(NAV_ITEMS.map((i) => i.href)).size).toBe(NAV_ITEMS.length);
    expect(new Set(NAV_ITEMS.map((i) => i.label)).size).toBe(NAV_ITEMS.length);
  });
  it("barra inferior móvil: hasta 4 accesos frecuentes, solo permitidos", () => {
    const s = buildSections({ role: "OWNER", modules: ALLM, features: ALL });
    expect(bottomLinks(s).map((l) => l.label)).toEqual(["Dashboard", "Ludoteca", "Guardería", "Reservas"]);
    const t = buildSections({ role: "TEACHER", modules: ["DAYCARE", "TEACHER_BOARD"], features: NONE });
    expect(bottomLinks(t).length).toBeLessThanOrEqual(4);
    expect(bottomLinks(t).every((l) => labels(t).includes(l.label))).toBe(true);
  });
  it("el enlace activo es el más específico", () => {
    const links = [{ href: "/reports" }, { href: "/reports/invoices" }, { href: "/settings/whatsapp" }, { href: "/settings/whatsapp/bot" }];
    expect(activeHref("/reports/invoices/abc", links)).toBe("/reports/invoices");
    expect(activeHref("/reports", links)).toBe("/reports");
    expect(activeHref("/settings/whatsapp/bot", links)).toBe("/settings/whatsapp/bot");
    expect(activeHref("/reportsX", links)).toBeNull();
  });
});

describe("dashboard: qué ve cada rol", () => {
  const mods = [...ALLM];
  it("el propietario ve ingresos; recepción no; el docente no ve dinero", () => {
    expect(dashboardPlan("OWNER", mods).widgets.has("revenue")).toBe(true);
    expect(dashboardPlan("ADMIN", mods).widgets.has("revenue")).toBe(true);
    expect(dashboardPlan("RECEPTION", mods).widgets.has("revenue")).toBe(false);
    const t = dashboardPlan("TEACHER", mods);
    for (const k of ["revenue", "cash", "overdue", "stock"] as const) expect(t.widgets.has(k)).toBe(false);
    expect(t.actions.map((a) => a.label)).not.toContain("Cobrar");
  });
  it("sin módulos no hay widgets ni accesos de ese módulo", () => {
    const p = dashboardPlan("OWNER", ALLM.filter((m) => !["DAYCARE", "TEACHER_BOARD", "SUBSCRIPTIONS"].includes(m)));
    expect(p.widgets.has("daycarePresent")).toBe(false); expect(p.widgets.has("overdue")).toBe(false);
    expect(p.actions.map((a) => a.label)).not.toContain("Asistencia");
    expect(dashboardPlan("OWNER", []).widgets.has("playgroundPresent")).toBe(false);
  });
  it("un SuperAdmin no tiene dashboard de establecimiento", () => {
    const p = dashboardPlan("SUPERADMIN", mods);
    expect(p.widgets.size).toBe(0); expect(p.actions).toEqual([]);
  });
});

describe("días de Lima y cumpleaños", () => {
  it("el día de Lima empieza a las 05:00 UTC y dura 24 h", () => {
    const { start, end } = limaDayBounds("2026-12-06");
    expect(start.toISOString()).toBe("2026-12-06T05:00:00.000Z"); expect(end.getTime() - start.getTime()).toBe(86_400_000);
  });
  it("lee la fecha de nacimiento tanto si se guardó a medianoche UTC como a mediodía de Lima", () => {
    expect(birthParts(new Date("2021-03-14T00:00:00Z"))).toEqual({ y: 2021, m: 3, d: 14 });
    expect(birthParts(new Date("2021-03-14T12:00:00-05:00"))).toEqual({ y: 2021, m: 3, d: 14 });
  });
  const kids = (...d: [string, string | null][]) => d.map(([n, b], i) => ({ id: String(i), fullName: n, birthDate: b ? new Date(b) : null }));
  it("ordena por cercanía, calcula la edad y respeta la ventana", () => {
    const r = upcomingBirthdays(kids(["Lejos", "2020-02-20T00:00:00Z"], ["Hoy", "2021-12-06T00:00:00Z"], ["Mañana", "2019-12-07T00:00:00Z"], ["En 14", "2022-12-20T00:00:00Z"], ["En 15", "2022-12-21T00:00:00Z"], ["Sin fecha", null]), "2026-12-06", 14);
    expect(r.map((x) => [x.name, x.inDays, x.turns])).toEqual([["Hoy", 0, 5], ["Mañana", 1, 7], ["En 14", 14, 4]]);
  });
  it("cruza el fin de año", () => {
    const r = upcomingBirthdays(kids(["Año nuevo", "2022-01-02T00:00:00Z"]), "2026-12-30", 14);
    expect(r[0]).toMatchObject({ inDays: 3, turns: 5, day: "2027-01-02" });
  });
  it("el 29 de febrero se celebra el 28 en años no bisiestos", () => {
    const r = upcomingBirthdays(kids(["Bisiesto", "2020-02-29T00:00:00Z"]), "2027-02-20", 14);
    expect(r[0]).toMatchObject({ day: "2027-02-28", inDays: 8, turns: 7 });
  });
  it("etiquetas", () => { expect(whenLabel(0)).toBe("hoy"); expect(whenLabel(1)).toBe("mañana"); expect(whenLabel(5)).toBe("en 5 días"); });
});

// V2-17 — acceso directo del mozo al mapa de mesas
describe("pantalla de inicio del mozo", () => {
  const waiter = [{ permission: "cash:use", effect: "DENY" as const }];           // atención que toma pedidos pero «envía a caja»: sin cobrar
  const ctx = (role: "OWNER" | "ADMIN" | "RECEPTION" | "TEACHER", over: Partial<Parameters<typeof homePath>[0]> = {}) => ({ role, modules: ALLM, features: ALL, ...over });
  it("recepción sin caja y con cafetería entra directo a «Cafetería y mesas»", () => {
    expect(homePath(ctx("RECEPTION", { overrides: waiter }))).toBe("/pos");
  });
  it("recepción con caja (el perfil por defecto), propietario, administrador y docente siguen entrando al Dashboard", () => {
    expect(homePath(ctx("RECEPTION"))).toBe("/dashboard");
    expect(homePath(ctx("OWNER"))).toBe("/dashboard");
    expect(homePath(ctx("ADMIN"))).toBe("/dashboard");
    expect(homePath(ctx("TEACHER"))).toBe("/dashboard");
    expect(homePath(ctx("TEACHER", { overrides: [{ permission: "pos:use", effect: "GRANT" }] }))).toBe("/dashboard");
    expect(homePath(ctx("SUPERADMIN" as never))).toBe("/dashboard");
  });
  it("sin el módulo de cafetería, o si se le quita tomar pedidos, no hay a dónde mandarlo: Dashboard", () => {
    expect(homePath(ctx("RECEPTION", { modules: ALLM.filter((m) => m !== "POS"), overrides: waiter }))).toBe("/dashboard");
    expect(homePath(ctx("RECEPTION", { overrides: [...waiter, { permission: "pos:use", effect: "DENY" }] }))).toBe("/dashboard");
  });
  it("sigue viendo en su menú lo que su permiso le da (incluido el Dashboard) y nada más", () => {
    const l = labels(buildSections({ role: "RECEPTION", modules: ALLM, features: ALL, overrides: waiter }));
    expect(l).toContain("Cafetería y mesas"); expect(l).toContain("Dashboard"); expect(l).toContain("Cocina"); expect(l).toContain("Familias");
    for (const x of ["Caja", "Cuentas", "Trabajadores", "Facturación SUNAT", "Reportes"]) expect(l).not.toContain(x);
  });
  it("barra inferior del móvil: «Cafetería y mesas» va primero para el mozo y no cambia para los demás", () => {
    const s = buildSections({ role: "RECEPTION", modules: ALLM, features: ALL, overrides: waiter });
    const b = bottomLinks(s, 4, homePath(ctx("RECEPTION", { overrides: waiter }))).map((x) => x.label);
    expect(b[0]).toBe("Cafetería y mesas"); expect(b).toHaveLength(4); expect(new Set(b).size).toBe(4); expect(b).toContain("Dashboard");
    const o = buildSections({ role: "OWNER", modules: ALLM, features: ALL });
    expect(bottomLinks(o, 4, "/dashboard").map((x) => x.label)).toEqual(["Dashboard", "Ludoteca", "Guardería", "Reservas"]);
  });
});
