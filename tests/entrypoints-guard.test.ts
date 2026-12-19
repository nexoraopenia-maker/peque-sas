import { describe, expect, it } from "vitest";
import ts from "typescript";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { CORE_PERMISSIONS, PERMISSION_MODULE } from "@/lib/rbac/permissions";

/**
 * Análisis estático de TODAS las Server Actions y rutas: nada puede quedar sin guardia de módulo (Fase 3, «403 real en servidor»).
 *  - Una acción cuyo permiso pertenece a un módulo queda bloqueada por `requirePermission` (que exige el módulo).
 *  - Una acción que solo exige permisos del NÚCLEO (caja, familias, ajustes) debe llamar a `requireModule(...)` o figurar a propósito en
 *    la lista de acciones del núcleo de abajo. Si añades una acción nueva sin guardia, esta prueba falla.
 *  - Las rutas (route.ts) no pueden usar `hasPermission` (solo mira el rol): deben usar `userCan` (rol + módulo).
 */
const CORE_ACTIONS: Record<string, string[]> = {
  "actions/branding.ts": ["saveBrandColorsAction", "resetBrandColorsAction", "uploadLogoAction", "setLogoUrlAction", "removeLogoAction"],   // V2-12 marca blanca: configuración del núcleo
  "actions/cash.ts": ["openCashAction", "closeCashAction"],
  "actions/pos.ts": ["cashMovementAction", "refundSaleAction", "savePaymentMethodAction"],   // ingresos/retiros, devoluciones y medios de pago son de la caja (núcleo); el resto de las acciones exige el módulo POS
  "actions/families.ts": ["createFamilyAction"],
  "actions/family-import.ts": ["uploadFamiliesCsvAction", "applyFamiliesImportAction", "discardFamiliesPreviewAction", "undoFamiliesImportAction"],   // families:write (núcleo)
  "actions/pickups.ts": ["addAuthorizedPickupAction", "revokeAuthorizedPickupAction", "setCanPickupAction", "setPickupValidityAction"],
  "actions/expenses.ts": ["createExpenseAction", "voidExpenseAction"],      // requieren expenses:* → módulo Gastos (los comprueba requirePermission)
  "actions/sunat.ts": [],
  "actions/billing.ts": ["startCheckoutAction", "reportPaymentAction", "sandboxPayAction"], // suscripción propia del cliente: núcleo
  "actions/password.ts": ["changePasswordAction"],
  "actions/auth.ts": ["loginAction", "logoutAction", "idleLogoutAction"],
  "actions/activate.ts": ["activateAccountAction"],
  "actions/portal.ts": ["parentLoginAction", "parentLogoutAction", "requestCodeAction"], // públicas: el módulo se comprueba dentro (lib/portal/auth)
  "actions/superadmin.ts": ["*"],                                           // todas usan requireSuperAdmin
  "actions/impersonation.ts": ["startImpersonationAction", "endImpersonationAction"],  // requireSuperAdmin / sesión de soporte vigente
};

const files = (d: string, out: string[] = [], re = /\.tsx?$/) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) files(p, out, re); else if (re.test(p)) out.push(p); } return out; };
type Info = { name: string; perms: string[]; mods: string[]; guards: string[] };

function exportedFunctions(file: string, source?: string): Info[] {
  const sf = ts.createSourceFile(file, source ?? readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const all = new Map<string, { exported: boolean; node: ts.FunctionDeclaration }>();
  sf.forEachChild((n) => { if (ts.isFunctionDeclaration(n) && n.name && n.body) all.set(n.name.text, { exported: !!n.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword), node: n }); });
  // Cada función recoge sus guardias y las de las funciones locales que invoca (p. ej. un `ctx()` que exige módulo y permiso)
  const collect = (name: string, seen = new Set<string>()): Info => {
    const info: Info = { name, perms: [], mods: [], guards: [] };
    if (seen.has(name)) return info;
    seen.add(name);
    const visit = (x: ts.Node) => {
      if (ts.isCallExpression(x) && ts.isIdentifier(x.expression)) {
        const fn = x.expression.text, arg = x.arguments[0];
        const lit = arg && ts.isStringLiteralLike(arg) ? arg.text : null;
        if (fn === "requirePermission" && lit) info.perms.push(lit);
        if ((fn === "requireModule" || fn === "requireFeature") && lit) info.mods.push(lit);   // «Feature» (WhatsApp, SUNAT, Reportes, Automatizaciones) también son módulos
        if (/^require(Permission|Module|User|Role|Guardian|BillingUser|SuperAdmin|Feature)$/.test(fn)) info.guards.push(fn);
        if (all.has(fn) && fn !== name) { const sub = collect(fn, seen); info.perms.push(...sub.perms); info.mods.push(...sub.mods); info.guards.push(...sub.guards); }
      }
      ts.forEachChild(x, visit);
    };
    visit(all.get(name)!.node.body!);
    return info;
  };
  return [...all].filter(([, v]) => v.exported).map(([name]) => collect(name));
}

describe("guardias de módulo en las Server Actions", () => {
  const actionFiles = files("actions");
  it("hay acciones que analizar", () => expect(actionFiles.length).toBeGreaterThan(15));

  it("toda acción exportada tiene una guardia de autenticación (ninguna es pública por olvido)", () => {
    // endImpersonationAction: se autoriza con la sesión de soporte vigente (cookie firmada + fila vigente + sesión viva del SuperAdmin), no con un rol
    const PUBLIC = new Set(["loginAction", "logoutAction", "idleLogoutAction", "activateAccountAction", "parentLoginAction", "parentLogoutAction", "requestCodeAction", "endImpersonationAction", "placeQrOrderAction"]);   // placeQrOrderAction: pedido público desde la carta QR; el servidor valida el establecimiento por su dirección, el módulo y vuelve a calcular todo (ver lib/menu/service)
    const bad = actionFiles.flatMap((f) => exportedFunctions(f).filter((i) => i.guards.length === 0 && !PUBLIC.has(i.name)).map((i) => `${f}: ${i.name}`));
    expect(bad).toEqual([]);
  });

  it("toda acción que solo exige permisos del núcleo llama a requireModule o está en la lista de acciones del núcleo", () => {
    const bad: string[] = [];
    for (const f of actionFiles) {
      const core = CORE_ACTIONS[f] ?? [];
      for (const i of exportedFunctions(f)) {
        if (i.perms.length === 0) continue;                                      // sin permiso por rol: lo cubren las otras pruebas (público / sesión propia)
        const moduleBound = i.perms.some((p) => PERMISSION_MODULE[p as keyof typeof PERMISSION_MODULE]);
        const onlyCore = i.perms.every((p) => CORE_PERMISSIONS.includes(p as never));
        if (moduleBound || i.mods.length > 0) continue;                           // ya exige un módulo
        if (onlyCore && !core.includes(i.name) && !core.includes("*")) bad.push(`${f}: ${i.name} (${i.perms.join(", ")})`);
      }
    }
    expect(bad, `Acciones sin guardia de módulo (agrega requireModule o, si son del núcleo, añádelas a CORE_ACTIONS):\n${bad.join("\n")}`).toEqual([]);
  });

  it("las acciones del núcleo listadas existen de verdad (la lista no se pudre)", () => {
    for (const [f, names] of Object.entries(CORE_ACTIONS)) {
      const have = exportedFunctions(f).map((i) => i.name);
      for (const n of names) if (n !== "*") expect(have, `${f} no exporta ${n}`).toContain(n);
    }
  });
});

describe("el analizador de guardias funciona (no da falsa tranquilidad)", () => {
  const rule = (i: Info) => !(i.perms.some((p) => PERMISSION_MODULE[p as keyof typeof PERMISSION_MODULE]) || i.mods.length > 0) && i.perms.every((p) => CORE_PERMISSIONS.includes(p as never));
  const run = (src: string) => exportedFunctions("x.ts", src).map((i) => [i.name, rule(i)] as const);
  it("marca una acción de núcleo sin requireModule y acepta las que lo tienen, directo o por una función local", () => {
    expect(run(`
      export async function a() { await requirePermission("cash:use"); }
      export async function b() { await requireModule("INVENTORY"); await requirePermission("cash:use"); }
      async function ctx() { await requireModule("DAYCARE"); return requirePermission("cash:use"); }
      export async function c() { await ctx(); }
      export async function d() { await requirePermission("daycare:attendance"); }
      export async function e() { await requireFeature("SUNAT"); await requirePermission("settings:manage"); }
    `)).toEqual([["a", true], ["b", false], ["c", false], ["d", false], ["e", false]]);
  });
});

describe("guardias de módulo en rutas y páginas", () => {
  it("ninguna ruta (route.ts) autoriza solo por rol con hasPermission: deben usar userCan (rol + módulo)", () => {
    const routes = files("app", [], /route\.ts$/);
    expect(routes.length).toBeGreaterThan(3);
    const bad = routes.filter((f) => /\bhasPermission\(/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
  it("las páginas con permisos compartidos exigen su módulo (portal, reservas, mensualidades)", () => {
    const need: [string, string][] = [["app/(dashboard)/settings/portal/page.tsx", "PARENT_PORTAL"], ["app/(dashboard)/reservations/settings/page.tsx", "RESERVATIONS"], ["app/(dashboard)/subscriptions/page.tsx", "SUBSCRIPTIONS"], ["app/(dashboard)/playground/page.tsx", "PLAYGROUND"], ["app/(dashboard)/daycare/page.tsx", "DAYCARE"]];
    for (const [f, m] of need) expect(readFileSync(f, "utf8"), f).toContain(`requireModule("${m}")`);
  });
  it("«extender tiempo» exige su propio permiso (recepción, administrador y dueño; las docentes no)", () => {
    const f = exportedFunctions("actions/playground.ts").find((i) => i.name === "extendSessionAction")!;
    expect(f.perms).toContain("playground:extend");
    expect(f.perms).not.toContain("playground:use");
  });
  it("el SuperAdmin es el único que cambia módulos: la acción y el servicio lo verifican", () => {
    expect(readFileSync("actions/superadmin.ts", "utf8")).toMatch(/export async function setTenantModulesAction[\s\S]{0,200}requireSuperAdmin\(\)/);
    expect(readFileSync("lib/superadmin/modules.ts", "utf8")).toMatch(/export async function setTenantModules[\s\S]{0,200}assertSuperAdmin\(i\.actorId\)/);
  });
});
