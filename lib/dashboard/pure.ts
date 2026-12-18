import { tenantHasModule, type ModuleKey } from "@/lib/plans/modules";
import { hasPermission, type Permission, type PermissionOverride, type Role } from "@/lib/rbac/permissions";

// Lógica pura del dashboard (sin BD): qué ve cada rol, límites de día en hora de Lima y cumpleaños próximos.

export type WidgetKey = "playgroundPresent" | "playgroundEnding" | "occupancy" | "daycarePresent" | "revenue" | "cash" | "reservations" | "events" | "birthdays" | "overdue" | "stock" | "memberships" | "workshops";
export type QuickAction = { href: string; label: string; hint: string; accent: "playground" | "daycare" | "reservations" | "cash" | "clients" };

const WIDGETS: { key: WidgetKey; perm: Permission; module?: ModuleKey }[] = [
  { key: "playgroundPresent", perm: "playground:use", module: "PLAYGROUND" },
  { key: "playgroundEnding", perm: "playground:use", module: "PLAYGROUND" },
  { key: "occupancy", perm: "playground:use", module: "PLAYGROUND" },
  { key: "daycarePresent", perm: "daycare:attendance", module: "DAYCARE" },
  { key: "revenue", perm: "reports:view" },                    // ingresos: solo quien ve reportes (propietario/administrador)
  { key: "cash", perm: "cash:use" },
  { key: "reservations", perm: "reservations:read", module: "RESERVATIONS" },
  { key: "events", perm: "reservations:read", module: "RESERVATIONS" },
  { key: "birthdays", perm: "families:read" },
  { key: "overdue", perm: "cash:use", module: "SUBSCRIPTIONS" },
  { key: "stock", perm: "inventory:manage", module: "INVENTORY" },
  { key: "memberships", perm: "memberships:sell", module: "MEMBERSHIPS" },
  { key: "workshops", perm: "workshops:run", module: "WORKSHOPS" },
];
const ACTIONS: (QuickAction & { perm: Permission; module?: ModuleKey })[] = [
  { href: "/playground", label: "Registrar ingreso", hint: "Entrada a ludoteca", accent: "playground", perm: "playground:use", module: "PLAYGROUND" },
  { href: "/daycare", label: "Asistencia", hint: "Guardería de hoy", accent: "daycare", perm: "daycare:attendance", module: "DAYCARE" },
  { href: "/reservations/new", label: "Nueva reserva", hint: "Cumpleaños, eventos", accent: "reservations", perm: "reservations:write", module: "RESERVATIONS" },
  { href: "/cash-register", label: "Cobrar", hint: "Caja y ventas", accent: "cash", perm: "cash:use" },
  { href: "/families", label: "Registrar familia", hint: "Apoderado y menor", accent: "clients", perm: "families:write" },
];

/** Qué widgets y accesos rápidos corresponden a un rol según los módulos del establecimiento. Se decide en el servidor. */
export function dashboardPlan(role: Role, modules: unknown, overrides?: readonly PermissionOverride[]): { widgets: Set<WidgetKey>; actions: QuickAction[] } {
  const ok = (perm: Permission, module?: ModuleKey) => hasPermission(role, perm, overrides) && (!module || tenantHasModule(modules, module));
  return {
    widgets: new Set(WIDGETS.filter((w) => ok(w.perm, w.module)).map((w) => w.key)),
    actions: ACTIONS.filter((a) => ok(a.perm, a.module)).map((a) => ({ href: a.href, label: a.label, hint: a.hint, accent: a.accent })),
  };
}

const DAY = 86_400_000;
/** Inicio (incluido) y fin (excluido) de un día de Lima (UTC-5 fijo, sin horario de verano). */
export function limaDayBounds(day: string): { start: Date; end: Date } {
  const start = new Date(`${day}T00:00:00-05:00`);
  return { start, end: new Date(start.getTime() + DAY) };
}

/** Fecha de nacimiento como año/mes/día. Si se guardó como medianoche UTC (campo «date» del formulario) se leen las partes UTC; si no, la hora de Lima. */
export function birthParts(d: Date): { y: number; m: number; d: number } {
  const utcMidnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  if (utcMidnight) return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
  const [y, m, dd] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(d).split("-").map(Number) as [number, number, number];
  return { y, m, d: dd };
}

const utcDay = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY;
export type Birthday = { id: string; name: string; inDays: number; turns: number; day: string };

/** Cumpleaños dentro de los próximos `windowDays` días (hoy incluido), ordenados por cercanía. El 29/feb se celebra el 28/feb en años no bisiestos. */
export function upcomingBirthdays(children: { id: string; fullName: string; birthDate: Date | null }[], today: string, windowDays = 14): Birthday[] {
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  const t0 = utcDay(ty, tm, td);
  const out: Birthday[] = [];
  for (const c of children) {
    if (!c.birthDate) continue;
    const b = birthParts(c.birthDate);
    for (const year of [ty, ty + 1]) {
      const leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
      const [m, d] = b.m === 2 && b.d === 29 && !leap ? [2, 28] : [b.m, b.d];
      const inDays = utcDay(year, m, d) - t0;
      if (inDays >= 0) {
        if (inDays <= windowDays && year - b.y >= 0) out.push({ id: c.id, name: c.fullName, inDays, turns: year - b.y, day: `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` });
        break;
      }
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name, "es"));
}

export const whenLabel = (inDays: number) => (inDays === 0 ? "hoy" : inDays === 1 ? "mañana" : `en ${inDays} días`);
