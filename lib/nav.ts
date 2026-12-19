import { tenantHasModule, type ModuleKey } from "@/lib/plans/modules";
import { tenantCan, type Role, type Permission, type PermissionOverride } from "@/lib/rbac/permissions";
import type { Feature } from "@/lib/plans/pure";

/**
 * Modelo de navegación del panel (lógica pura, sin React). Los elementos se filtran en el SERVIDOR por rol, módulos y plan:
 * al navegador solo llegan los enlaces permitidos. Ocultar un enlace NO es la protección: cada ruta y acción sigue autorizando en servidor.
 */
export type NavGroupKey = "operacion" | "finanzas" | "clientes" | "configuracion";
export type NavIcon = "dashboard" | "playground" | "daycare" | "board" | "reservations" | "cash" | "invoices" | "expenses" | "inventory" | "reports" | "receipts" | "families" | "marketing" | "inbox" | "whatsapp" | "bot" | "automations" | "incidents" | "sunat" | "portal" | "users" | "billing" | "pos" | "kitchen" | "tables" | "membership" | "workshop" | "brand";
export type NavAccent = "playground" | "daycare" | "reservations" | "cash" | "clients" | "settings";

export type NavItem = { href: string; label: string; icon: NavIcon; group: NavGroupKey; accent: NavAccent; perm: Permission; module?: ModuleKey; /** basta con UNO de estos módulos (p. ej. Incidencias: ludoteca o guardería) */ anyModule?: ModuleKey[]; feature?: Feature };
export type NavLink = Pick<NavItem, "href" | "label" | "icon" | "accent">;
export type NavSection = { key: NavGroupKey; label: string; items: NavLink[] };

export const GROUP_LABEL: Record<NavGroupKey, string> = { operacion: "Operación", finanzas: "Finanzas", clientes: "Clientes", configuracion: "Configuración" };
const ORDER: NavGroupKey[] = ["operacion", "finanzas", "clientes", "configuracion"];

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard", group: "operacion", accent: "playground", perm: "dashboard:view" },
  { href: "/playground", label: "Ludoteca", icon: "playground", group: "operacion", accent: "playground", perm: "playground:use", module: "PLAYGROUND" },
  { href: "/playground/accounts", label: "Cuentas", icon: "receipts", group: "operacion", accent: "playground", perm: "cash:use", module: "ACCOUNTS" },
  { href: "/pos", label: "Cafetería y mesas", icon: "pos", group: "operacion", accent: "cash", perm: "pos:use", module: "POS" },
  { href: "/menu", label: "Carta digital", icon: "pos", group: "operacion", accent: "cash", perm: "menu:manage", module: "MENU" },
  { href: "/kitchen", label: "Cocina", icon: "kitchen", group: "operacion", accent: "cash", perm: "kitchen:use", module: "KITCHEN" },
  { href: "/workshops", label: "Talleres", icon: "workshop", group: "operacion", accent: "daycare", perm: "workshops:run", module: "WORKSHOPS" },
  { href: "/daycare", label: "Guardería", icon: "daycare", group: "operacion", accent: "daycare", perm: "daycare:attendance", module: "DAYCARE" },
  { href: "/teachers/board", label: "Pizarra", icon: "board", group: "operacion", accent: "daycare", perm: "teacherboard:use", module: "TEACHER_BOARD" },
  { href: "/incidents", label: "Incidencias y retiros", icon: "incidents", group: "operacion", accent: "daycare", perm: "incidents:view", anyModule: ["PLAYGROUND", "DAYCARE"] },
  { href: "/reservations", label: "Reservas", icon: "reservations", group: "operacion", accent: "reservations", perm: "reservations:read", module: "RESERVATIONS" },
  { href: "/cash-register", label: "Caja", icon: "cash", group: "finanzas", accent: "cash", perm: "cash:use" },
  { href: "/subscriptions", label: "Mensualidades", icon: "invoices", group: "finanzas", accent: "cash", perm: "cash:use", module: "SUBSCRIPTIONS" },
  { href: "/expenses", label: "Gastos", icon: "expenses", group: "finanzas", accent: "cash", perm: "expenses:record" },
  { href: "/cash-register/areas", label: "Caja por áreas", icon: "cash", group: "finanzas", accent: "cash", perm: "cash:use" },
  { href: "/products", label: "Inventario", icon: "inventory", group: "finanzas", accent: "cash", perm: "inventory:manage" },
  { href: "/reports", label: "Reportes", icon: "reports", group: "finanzas", accent: "cash", perm: "reports:view", feature: "REPORTS" },
  { href: "/reports/invoices", label: "Comprobantes", icon: "receipts", group: "finanzas", accent: "cash", perm: "sunat:manage" },
  { href: "/families", label: "Familias", icon: "families", group: "clientes", accent: "clients", perm: "families:read" },
  { href: "/memberships", label: "Membresías", icon: "membership", group: "clientes", accent: "clients", perm: "memberships:sell", module: "MEMBERSHIPS" },
  { href: "/marketing", label: "Marketing", icon: "marketing", group: "clientes", accent: "clients", perm: "coupons:view" },
  { href: "/whatsapp/inbox", label: "Bandeja WhatsApp", icon: "inbox", group: "clientes", accent: "clients", perm: "whatsapp:use", feature: "WHATSAPP" },
  { href: "/settings/whatsapp", label: "WhatsApp", icon: "whatsapp", group: "configuracion", accent: "settings", perm: "whatsapp:configure", feature: "WHATSAPP" },
  { href: "/settings/whatsapp/bot", label: "Chatbot", icon: "bot", group: "configuracion", accent: "settings", perm: "whatsapp:configure", feature: "WHATSAPP" },
  { href: "/settings/automations", label: "Automatizaciones", icon: "automations", group: "configuracion", accent: "settings", perm: "automations:manage", feature: "AUTOMATIONS" },
  { href: "/settings/sunat", label: "Facturación SUNAT", icon: "sunat", group: "configuracion", accent: "settings", perm: "settings:manage", feature: "SUNAT" },
  { href: "/settings/payments", label: "Medios de pago", icon: "cash", group: "configuracion", accent: "settings", perm: "settings:manage" },
  { href: "/settings/branding", label: "Marca y apariencia", icon: "brand", group: "configuracion", accent: "settings", perm: "settings:manage" },
  { href: "/settings/portal", label: "Portal de padres", icon: "portal", group: "configuracion", accent: "settings", perm: "settings:limited", module: "PARENT_PORTAL" },
  { href: "/settings/users", label: "Trabajadores", icon: "users", group: "configuracion", accent: "settings", perm: "users:manage" },
  { href: "/settings/audit", label: "Auditoría", icon: "reports", group: "configuracion", accent: "settings", perm: "settings:manage" },
  { href: "/billing", label: "Suscripción", icon: "billing", group: "configuracion", accent: "settings", perm: "settings:manage" },
];

export type NavContext = { role: Role; modules: unknown; features: Record<Feature, boolean>; overrides?: readonly PermissionOverride[] };

export function allowedItems(ctx: NavContext, items: NavItem[] = NAV_ITEMS): NavItem[] {
  // rol + módulo del permiso (tenantCan) + módulo propio del elemento (para permisos compartidos, p. ej. «settings:limited»)
  return items.filter((i) => tenantCan(ctx.role, ctx.modules, i.perm, ctx.overrides) && (!i.module || tenantHasModule(ctx.modules, i.module)) && (!i.anyModule || i.anyModule.some((m) => tenantHasModule(ctx.modules, m))) && (!i.feature || ctx.features[i.feature]));
}

/** Secciones con sus enlaces permitidos; las secciones vacías no se muestran. */
export function buildSections(ctx: NavContext): NavSection[] {
  const allowed = allowedItems(ctx);
  return ORDER.map((key) => ({ key, label: GROUP_LABEL[key], items: allowed.filter((i) => i.group === key).map(({ href, label, icon, accent }) => ({ href, label, icon, accent })) })).filter((s) => s.items.length > 0);
}

/**
 * Pantalla de inicio de cada persona tras iniciar sesión (ruta /inicio). Un MOZO —personal de atención (RECEPTION) que toma pedidos
 * (`pos:use` con el módulo de cafetería) pero NO cobra (sin `cash:use`; ahí es donde «envía a caja»)— entra directo al mapa de «Cafetería y mesas».
 * Todos los demás (propietario, administrador, docente, recepción con caja) siguen entrando al Dashboard. Es solo el punto de entrada: no quita
 * ni da permisos; el Dashboard y el resto de sus pantallas siguen en su menú y cada ruta autoriza en servidor.
 * Se decide con los permisos EFECTIVOS (rol + excepciones por usuario + módulos del establecimiento), nunca con un dato del navegador.
 */
export const HOME_DEFAULT = "/dashboard";
export const HOME_WAITER = "/pos";
export function homePath(ctx: NavContext): string {
  if (ctx.role !== "RECEPTION") return HOME_DEFAULT;
  const can = (perm: Permission) => tenantCan(ctx.role, ctx.modules, perm, ctx.overrides);
  return can("pos:use") && tenantHasModule(ctx.modules, "POS") && !can("cash:use") ? HOME_WAITER : HOME_DEFAULT;
}

/** Barra inferior del móvil: hasta 4 accesos frecuentes (en este orden de preferencia) y «Más» para el resto. Si la persona entra por otra pantalla que el Dashboard (`home`), esa va primero. */
const BOTTOM_PREFERENCE = ["/dashboard", "/playground", "/daycare", "/reservations", "/cash-register", "/families"];
export function bottomLinks(sections: NavSection[], max = 4, home?: string): NavLink[] {
  const all = sections.flatMap((s) => s.items);
  const out: NavLink[] = [];
  for (const href of [...(home && home !== HOME_DEFAULT ? [home] : []), ...BOTTOM_PREFERENCE]) {
    if (out.some((l) => l.href === href)) continue; const l = all.find((i) => i.href === href); if (l) out.push(l); if (out.length === max) break; }
  return out;
}

/** El enlace activo es el de la ruta MÁS específica que coincide (así «/reports» no se marca activo en «/reports/invoices»). */
export function activeHref(pathname: string, links: { href: string }[]): string | null {
  const m = links.filter((l) => pathname === l.href || pathname.startsWith(l.href + "/")).sort((a, b) => b.href.length - a.href.length)[0];
  return m?.href ?? null;
}
