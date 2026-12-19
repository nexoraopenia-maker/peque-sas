import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { readFileSync } from "node:fs";
import { MODULES, MODULE_KEYS, dependentsOf, diffModules, explainChange, explainSet, isModuleKey, moduleSet, requiresOf, sortModules, tenantHasModule, violations, storedModules, isExplicitModuleList, EXPLICIT_MODULES, MODULE_GROUPS, type ModuleKey } from "@/lib/plans/modules";
import { TEMPLATES, matchTemplate, templateErrors, templateModules } from "@/lib/plans/templates";
import { CORE_PERMISSIONS, PERMISSION_MODULE, ROLE_PERMISSIONS, hasPermission, tenantCan, type Permission } from "@/lib/rbac/permissions";
import { featureEnabled } from "@/lib/plans/pure";

describe("registro de módulos", () => {
  it("hay 20 módulos, claves únicas y todos los que pidió el producto", () => {
    expect(MODULES).toHaveLength(20);
    expect(new Set(MODULE_KEYS).size).toBe(20);
    for (const k of ["ACCOUNTS", "MENU", "KITCHEN"]) expect(isModuleKey(k)).toBe(true);   // V2-16: Cuentas, Carta digital y Cocina por separado
    for (const k of ["PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS", "RESERVATIONS", "INVENTORY", "EXPENSES", "SUNAT", "MARKETING", "WHATSAPP", "PARENT_PORTAL", "TEACHER_BOARD", "STAFF", "REPORTS", "AUTOMATIONS", "POS", "MEMBERSHIPS", "WORKSHOPS"]) expect(isModuleKey(k)).toBe(true);
  });
  it("las dependencias apuntan a módulos que existen y no forman ciclos", () => {
    for (const m of MODULES) for (const r of m.requires) { expect(isModuleKey(r)).toBe(true); expect(requiresOf(r)).not.toContain(m.key); }
    expect(requiresOf("SUBSCRIPTIONS")).toEqual(["DAYCARE"]); expect(requiresOf("TEACHER_BOARD")).toEqual(["DAYCARE"]); expect(requiresOf("AUTOMATIONS")).toEqual(["WHATSAPP"]); expect(requiresOf("POS")).toEqual(["INVENTORY"]); expect(requiresOf("MEMBERSHIPS")).toEqual(["PLAYGROUND"]);
    expect(dependentsOf("DAYCARE").sort()).toEqual(["SUBSCRIPTIONS", "TEACHER_BOARD"]); expect(dependentsOf("WHATSAPP")).toEqual(["AUTOMATIONS"]); expect(dependentsOf("INVENTORY")).toEqual(["POS"]); expect(dependentsOf("PLAYGROUND").sort()).toEqual(["ACCOUNTS", "MEMBERSHIPS"]);
  });
  it("lo guardado se valida al leer: claves desconocidas o basura no dan acceso", () => {
    expect([...moduleSet(["DAYCARE", "HACK", 5, null, "DAYCARE"])]).toEqual(["DAYCARE"]);
    expect(moduleSet("DAYCARE").size).toBe(0); expect(moduleSet(null).size).toBe(0); expect(moduleSet({ DAYCARE: true }).size).toBe(0);
    expect(tenantHasModule(["PLAYGROUND"], "DAYCARE")).toBe(false); expect(tenantHasModule(["PLAYGROUND"], "PLAYGROUND")).toBe(true);
  });
});

describe("dependencias y mensajes", () => {
  it("activar Mensualidades sin Guardería: pide activar Guardería primero", () => {
    expect(explainChange(["PLAYGROUND"], ["PLAYGROUND", "SUBSCRIPTIONS"])).toEqual(["«Mensualidades» requiere «Guardería». Activa «Guardería» primero."]);
    expect(explainChange([], ["TEACHER_BOARD"])).toEqual(["«Pizarra» requiere «Guardería». Activa «Guardería» primero."]);
    expect(explainChange([], ["AUTOMATIONS"])).toEqual(["«Automatizaciones (chatbot y avisos)» requiere «WhatsApp». Activa «WhatsApp» primero."]);
  });
  it("desactivar Guardería con dependientes activos: explica cuáles y qué hacer", () => {
    expect(explainChange(["DAYCARE", "SUBSCRIPTIONS"], ["SUBSCRIPTIONS"])).toEqual(["No se puede desactivar «Guardería» mientras «Mensualidades» esté activo. Desactívalo primero."]);
    expect(explainChange(["DAYCARE", "SUBSCRIPTIONS", "TEACHER_BOARD"], ["SUBSCRIPTIONS", "TEACHER_BOARD"])).toEqual(["No se puede desactivar «Guardería» mientras «Mensualidades» y «Pizarra» estén activos. Desactívalos primero."]);
    expect(explainChange(["WHATSAPP", "AUTOMATIONS"], ["AUTOMATIONS"])[0]).toMatch(/No se puede desactivar «WhatsApp».*«Automatizaciones/);
  });
  it("cambios válidos no dan mensajes: activar juntos o desactivar juntos", () => {
    expect(explainChange([], ["DAYCARE", "SUBSCRIPTIONS", "TEACHER_BOARD"])).toEqual([]);
    expect(explainChange(["DAYCARE", "SUBSCRIPTIONS"], [])).toEqual([]);
    expect(explainChange(["DAYCARE", "SUBSCRIPTIONS"], ["DAYCARE"])).toEqual([]);
    expect(violations(MODULE_KEYS)).toEqual([]);
  });
  it("ordena y calcula diferencias", () => {
    expect(sortModules(["STAFF", "DAYCARE", "PLAYGROUND"])).toEqual(["PLAYGROUND", "DAYCARE", "STAFF"]);
    expect(diffModules(["PLAYGROUND", "DAYCARE"], ["DAYCARE", "SUNAT"])).toEqual({ enabled: ["SUNAT"], disabled: ["PLAYGROUND"] });
  });
});

describe("plantillas", () => {
  it("las cuatro plantillas pedidas más «Personalizado» existen y todas cumplen las dependencias", () => {
    expect(TEMPLATES.map((t) => t.label)).toEqual(["Solo ludoteca", "Solo guardería", "Ludoteca + guardería", "Ludoteca + eventos", "Ludoteca + cafetería", "Personalizado"]);
    expect(templateErrors()).toEqual([]);
    for (const t of TEMPLATES) if (t.modules) expect(explainSet(t.modules)).toEqual([]);
  });
  it("lo que incluye cada una", () => {
    const m = (k: Parameters<typeof templateModules>[0]) => new Set(templateModules(k));
    expect(m("LUDOTECA").has("PLAYGROUND")).toBe(true); expect(m("LUDOTECA").has("DAYCARE")).toBe(false); expect(m("LUDOTECA").has("RESERVATIONS")).toBe(false);
    expect(m("GUARDERIA").has("DAYCARE") && m("GUARDERIA").has("SUBSCRIPTIONS") && m("GUARDERIA").has("TEACHER_BOARD")).toBe(true); expect(m("GUARDERIA").has("PLAYGROUND")).toBe(false);
    expect(["PLAYGROUND", "DAYCARE", "SUBSCRIPTIONS", "TEACHER_BOARD"].every((k) => m("LUDOTECA_GUARDERIA").has(k as ModuleKey))).toBe(true);
    expect(m("LUDOTECA_EVENTOS").has("RESERVATIONS") && m("LUDOTECA_EVENTOS").has("PLAYGROUND")).toBe(true); expect(m("LUDOTECA_EVENTOS").has("DAYCARE")).toBe(false);
    expect(templateModules("CUSTOM")).toBeNull();
  });
  it("detecta qué plantilla coincide exactamente; si no, «Personalizado»", () => {
    expect(matchTemplate(templateModules("LUDOTECA")!)).toBe("LUDOTECA");
    expect(matchTemplate([...templateModules("LUDOTECA")!, "SUNAT"])).toBe("CUSTOM");
    expect(matchTemplate([])).toBe("CUSTOM");
  });
});

describe("permisos y módulos", () => {
  const ALL = Object.keys(Object.fromEntries([...new Set(Object.values(ROLE_PERMISSIONS).flatMap((s) => [...s])).values()].map((p) => [p, 1]))) as Permission[];
  it("todo permiso está clasificado: o habilita un módulo existente o es del núcleo (una prueba avisa si se añade uno sin clasificar)", () => {
    for (const p of ALL) expect(Boolean(PERMISSION_MODULE[p]) !== CORE_PERMISSIONS.includes(p), `permiso sin clasificar: ${p}`).toBe(true);
    for (const m of Object.values(PERMISSION_MODULE)) expect(isModuleKey(m)).toBe(true);
  });
  it("sin el módulo, el rol por sí solo no basta; con él, sí", () => {
    expect(hasPermission("OWNER", "daycare:attendance")).toBe(true);
    expect(tenantCan("OWNER", ["PLAYGROUND"], "daycare:attendance")).toBe(false);
    expect(tenantCan("OWNER", ["DAYCARE"], "daycare:attendance")).toBe(true);
    expect(tenantCan("TEACHER", ["DAYCARE"], "daycare:manage")).toBe(false);            // el módulo no concede lo que el rol no tiene
    expect(tenantCan("OWNER", [], "cash:use")).toBe(true);                                // núcleo: caja siempre
    expect(tenantCan("OWNER", [], "dashboard:view")).toBe(true);
  });
  it("«extender tiempo»: recepción, administrador y dueño; docentes no", () => {
    expect(hasPermission("OWNER", "playground:extend")).toBe(true); expect(hasPermission("ADMIN", "playground:extend")).toBe(true); expect(hasPermission("RECEPTION", "playground:extend")).toBe(true);
    expect(hasPermission("TEACHER", "playground:extend")).toBe(false); expect(hasPermission("SUPERADMIN", "playground:extend")).toBe(false);
    expect(hasPermission("TEACHER", "playground:use")).toBe(true);                        // las docentes siguen usando la ludoteca
    expect(PERMISSION_MODULE["playground:extend"]).toBe("PLAYGROUND");
  });
  it("los permisos pedidos por el producto quedan atados a su módulo", () => {
    const want: [Permission, ModuleKey][] = [["reservations:read", "RESERVATIONS"], ["reservations:write", "RESERVATIONS"], ["inventory:manage", "INVENTORY"], ["expenses:record", "EXPENSES"], ["expenses:manage", "EXPENSES"], ["sunat:manage", "SUNAT"], ["sunat:issue", "SUNAT"], ["coupons:view", "MARKETING"], ["marketing:manage", "MARKETING"], ["whatsapp:use", "WHATSAPP"], ["whatsapp:configure", "WHATSAPP"], ["teacherboard:use", "TEACHER_BOARD"], ["users:manage", "STAFF"], ["reports:view", "REPORTS"], ["daycare:manage", "DAYCARE"]];
    for (const [p, m] of want) expect(PERMISSION_MODULE[p]).toBe(m);
  });
  it("las funciones por plan (WhatsApp, SUNAT, Reportes, Automatizaciones) son módulos", () => {
    expect(featureEnabled({ modules: ["REPORTS"] }, "REPORTS")).toBe(true); expect(featureEnabled({ modules: [] }, "REPORTS")).toBe(false);
    expect(featureEnabled({ modules: ["AUTOMATIONS"] }, "AUTOMATIONS")).toBe(false); expect(featureEnabled({ modules: ["WHATSAPP", "AUTOMATIONS"] }, "AUTOMATIONS")).toBe(true);
  });
});

describe("migración 0019: no pierde el estado actual de los clientes (base en memoria)", () => {
  async function migrate(rows: { id: string; modules: string[]; plan: { reports: number; automations: number } }[]) {
    const c = createClient({ url: ":memory:" });
    await c.execute(`CREATE TABLE "Plan" ("id" TEXT PRIMARY KEY, "modules" JSONB NOT NULL DEFAULT '[]', "reportsEnabled" BOOLEAN NOT NULL DEFAULT 1, "automationsEnabled" BOOLEAN NOT NULL DEFAULT 0)`);
    await c.execute(`CREATE TABLE "Tenant" ("id" TEXT PRIMARY KEY, "planId" TEXT NOT NULL, "modules" JSONB NOT NULL DEFAULT '[]')`);
    for (const r of rows) {
      await c.execute({ sql: `INSERT INTO "Plan" ("id","modules","reportsEnabled","automationsEnabled") VALUES (?,?,?,?)`, args: [`p-${r.id}`, JSON.stringify(r.modules), r.plan.reports, r.plan.automations] });
      await c.execute({ sql: `INSERT INTO "Tenant" ("id","planId","modules") VALUES (?,?,?)`, args: [r.id, `p-${r.id}`, JSON.stringify(r.modules)] });
    }
    const sql = readFileSync("prisma/migrations/0019_modules/migration.sql", "utf8");
    const statements = sql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?)*$/.test(s));
    await c.batch(statements.map((s) => ({ sql: s })), "write");
    const got = async (t: string) => ((await c.execute(`SELECT id, modules FROM "${t}"`)).rows.map((r) => [String(r.id), (JSON.parse(String(r.modules)) as string[]).sort()] as const));
    return { c, tenants: new Map(await got("Tenant")), plans: new Map(await got("Plan")), rerun: async () => { await c.batch(statements.map((s) => ({ sql: s })), "write"); return new Map(await got("Tenant")); } };
  }
  const always = ["EXPENSES", "INVENTORY", "MARKETING", "PARENT_PORTAL", "RESERVATIONS", "STAFF"];
  it("conserva lo que tenían y agrega lo que antes estaba disponible para todos", async () => {
    const m = await migrate([
      { id: "a", modules: ["PLAYGROUND"], plan: { reports: 1, automations: 0 } },
      { id: "b", modules: ["PLAYGROUND", "DAYCARE", "WHATSAPP", "SUNAT"], plan: { reports: 1, automations: 1 } },
      { id: "c", modules: [], plan: { reports: 0, automations: 1 } },
      { id: "d", modules: ["DAYCARE"], plan: { reports: 0, automations: 0 } },
    ]);
    expect(m.tenants.get("a")).toEqual([...always, "PLAYGROUND", "REPORTS"].sort());                                    // sin Guardería: sin Pizarra ni Mensualidades
    expect(m.tenants.get("b")).toEqual([...always, "AUTOMATIONS", "DAYCARE", "PLAYGROUND", "REPORTS", "SUBSCRIPTIONS", "SUNAT", "TEACHER_BOARD", "WHATSAPP"].sort());
    expect(m.tenants.get("c")).toEqual([...always, "REPORTS"].slice(0, 6).sort());                                     // plan sin reportes, y sin WhatsApp no hay automatizaciones
    expect(m.tenants.get("d")).toEqual([...always, "DAYCARE", "SUBSCRIPTIONS", "TEACHER_BOARD"].sort());               // Guardería arrastra Pizarra y Mensualidades; sin reportes
    expect(m.plans.get("p-b")).toEqual(m.tenants.get("b"));
    for (const [, mods] of m.tenants) expect(explainSet(mods.filter(isModuleKey))).toEqual([]);                          // el resultado cumple las dependencias
  });
  it("es idempotente: aplicarla otra vez no cambia nada ni duplica claves", async () => {
    const m = await migrate([{ id: "a", modules: ["PLAYGROUND", "DAYCARE", "WHATSAPP"], plan: { reports: 1, automations: 1 } }]);
    const first = m.tenants.get("a")!;
    expect((await m.rerun()).get("a")).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
  });
});

describe("chatbot: herramientas según módulos", () => {
  it("sin «Reservas y eventos» no ofrece disponibilidad ni solicitudes de reserva", async () => {
    const { toolDefsFor } = await import("@/lib/whatsapp/bot/tools");
    const names = (m: unknown) => toolDefsFor(m).map((t) => t.name);
    expect(names(["WHATSAPP", "AUTOMATIONS"])).not.toContain("check_availability");
    expect(names(["WHATSAPP", "AUTOMATIONS"])).not.toContain("request_reservation");
    expect(names(["WHATSAPP", "AUTOMATIONS"])).toContain("get_prices");
    expect(names(["WHATSAPP", "AUTOMATIONS"])).toContain("handoff_to_human");
    expect(names(["WHATSAPP", "AUTOMATIONS", "RESERVATIONS"])).toEqual(expect.arrayContaining(["check_availability", "request_reservation"]));
  });
});

describe("V2-16: Cuentas, Carta digital y Cocina como módulos propios (sin migrar datos)", () => {
  it("cada módulo aparece en exactamente un grupo del panel, y «Operación diaria» tiene los que pidió el producto", () => {
    const all = MODULE_GROUPS.flatMap((g) => g.keys);
    expect(all.slice().sort()).toEqual(MODULE_KEYS.slice().sort());
    expect(new Set(all).size).toBe(all.length);
    expect(MODULE_GROUPS[0]!.keys).toEqual(["PLAYGROUND", "ACCOUNTS", "RESERVATIONS", "POS", "MENU", "KITCHEN", "INVENTORY"]);
  });
  it("una lista guardada ANTES (sin marca) los hereda de su padre: ningún cliente ni plan pierde nada", () => {
    expect(tenantHasModule(["PLAYGROUND"], "ACCOUNTS")).toBe(true);
    expect(tenantHasModule(["INVENTORY", "POS"], "MENU")).toBe(true);
    expect(tenantHasModule(["INVENTORY", "POS"], "KITCHEN")).toBe(true);
    expect(tenantHasModule(["INVENTORY"], "MENU")).toBe(false);             // sin el padre no hay herencia
    expect(tenantHasModule(["DAYCARE"], "ACCOUNTS")).toBe(false);
  });
  it("una lista guardada desde V2-16 (con marca) es EXACTA: lo apagado queda apagado", () => {
    const saved = storedModules(new Set(["PLAYGROUND", "INVENTORY", "POS", "MENU"] as const));
    expect(saved).toContain(EXPLICIT_MODULES);
    expect(isExplicitModuleList(saved)).toBe(true);
    expect(tenantHasModule(saved, "MENU")).toBe(true);
    expect(tenantHasModule(saved, "KITCHEN")).toBe(false);
    expect(tenantHasModule(saved, "ACCOUNTS")).toBe(false);
    expect([...moduleSet(saved)]).not.toContain(EXPLICIT_MODULES as never);   // la marca nunca es un módulo
  });
  it("las dependencias se validan: Carta y Cocina requieren Cafetería; Cuentas requiere Ludoteca", () => {
    expect(requiresOf("MENU")).toEqual(["POS"]); expect(requiresOf("KITCHEN")).toEqual(["POS"]); expect(requiresOf("ACCOUNTS")).toEqual(["PLAYGROUND"]);
    expect(explainSet(["MENU"])).not.toEqual([]);
    expect(explainChange(["INVENTORY", "POS", "MENU"], ["INVENTORY", "MENU"]).join(" ")).toMatch(/No se puede desactivar «Cafetería y comandas»/);
  });
});
