// Módulos habilitables por establecimiento (Fase 3). Lógica pura, sin BD ni React: la usan el servidor (permisos), el menú, el panel del
// SuperAdmin y las pruebas. `Tenant.modules` guarda la lista de claves activas (Json); las claves desconocidas se ignoran al leer.
//
// NÚCLEO (siempre activo, no es módulo): dashboard, familias, caja y suscripción propia.

export type ModuleKey =
  | "PLAYGROUND" | "DAYCARE" | "TEACHER_BOARD" | "SUBSCRIPTIONS" | "RESERVATIONS" | "INVENTORY" | "EXPENSES" | "REPORTS"
  | "SUNAT" | "MARKETING" | "WHATSAPP" | "AUTOMATIONS" | "PARENT_PORTAL" | "STAFF" | "POS" | "MEMBERSHIPS" | "WORKSHOPS"
  | "ACCOUNTS" | "MENU" | "KITCHEN";

export type ModuleDef = { key: ModuleKey; label: string; description: string; requires: ModuleKey[] };

export const MODULES: ModuleDef[] = [
  { key: "PLAYGROUND", label: "Ludoteca", description: "Ingresos, tiempo en vivo, ampliaciones, cuponeras y cobro por tiempo.", requires: [] },
  { key: "DAYCARE", label: "Guardería", description: "Matrículas, asistencia, incidencias y reporte diario a los padres.", requires: [] },
  { key: "TEACHER_BOARD", label: "Pizarra", description: "Registro táctil de comidas, siestas y cuidados para las docentes.", requires: ["DAYCARE"] },
  { key: "SUBSCRIPTIONS", label: "Mensualidades", description: "Cuotas mensuales de la guardería, vencimientos y cobros.", requires: ["DAYCARE"] },
  { key: "ACCOUNTS", label: "Cuentas", description: "Cuentas de consumo abiertas de la ludoteca: cargos por tiempo y productos, y cobro al final.", requires: ["PLAYGROUND"] },
  { key: "RESERVATIONS", label: "Reservas y eventos", description: "Calendario, cumpleaños, eventos, adelantos y recordatorios.", requires: [] },
  { key: "INVENTORY", label: "Inventario y ventas", description: "Productos, stock y venta de productos en caja.", requires: [] },
  { key: "POS", label: "Cafetería y comandas", description: "Mapa de mesas, comandas con flujo de estados, pantalla de cocina, para llevar y mostrador, y cobro por cuenta.", requires: ["INVENTORY"] },
  { key: "MENU", label: "Carta digital (QR)", description: "Carta pública por QR, configurador de platos y pedidos de los clientes desde la mesa.", requires: ["POS"] },
  { key: "KITCHEN", label: "Cocina", description: "Pantalla de cocina con los pedidos por preparar e impresión de comandas.", requires: ["POS"] },
  { key: "MEMBERSHIPS", label: "Membresías y paquetes", description: "Planes semanales, mensuales, familiares y de horas o visitas; saldos, vencimientos, renovaciones y descuentos en el cobro de ludoteca.", requires: ["PLAYGROUND"] },
  { key: "WORKSHOPS", label: "Talleres", description: "Talleres educativos y didácticos: horarios y cupos, calendario, inscripciones con pago y lista de espera, asistencia, actividades y seguimiento del progreso.", requires: [] },
  { key: "EXPENSES", label: "Gastos", description: "Registro de gastos y egresos, con o sin dinero del cajón.", requires: [] },
  { key: "REPORTS", label: "Reportes", description: "Ingresos, egresos, utilidad y exportación.", requires: [] },
  { key: "SUNAT", label: "Comprobantes electrónicos (SUNAT)", description: "Boletas y facturas electrónicas, notas de crédito y reintentos.", requires: [] },
  { key: "MARKETING", label: "Marketing y fidelización", description: "Cupones, puntos y campañas segmentadas.", requires: [] },
  { key: "WHATSAPP", label: "WhatsApp", description: "Número propio, bandeja de conversaciones y chatbot.", requires: [] },
  { key: "AUTOMATIONS", label: "Automatizaciones (chatbot y avisos)", description: "Chatbot con IA (consume cupo mensual de respuestas) y avisos automáticos a padres y propietario: ingreso/salida, reporte diario, mensualidades, cumpleaños, encuestas y reporte semanal.", requires: ["WHATSAPP"] },
  { key: "PARENT_PORTAL", label: "Portal de padres", description: "Acceso de los apoderados a sus hijos, pagos y reservas.", requires: [] },
  { key: "STAFF", label: "Trabajadores", description: "Alta de personal, roles y permisos (dentro del tope de usuarios del plan).", requires: [] },
];

export const MODULE_KEYS = MODULES.map((m) => m.key) as ModuleKey[];

/** Cómo se agrupan los interruptores en el panel del SuperAdmin (V2-16). Una prueba exige que cada módulo esté en exactamente un grupo. */
export const MODULE_GROUPS: { label: string; hint: string; keys: ModuleKey[] }[] = [
  { label: "Operación diaria", hint: "Lo que el equipo usa en el local.", keys: ["PLAYGROUND", "ACCOUNTS", "RESERVATIONS", "POS", "MENU", "KITCHEN", "INVENTORY"] },
  { label: "Guardería", hint: "", keys: ["DAYCARE", "TEACHER_BOARD", "SUBSCRIPTIONS"] },
  { label: "Clientes y programas", hint: "", keys: ["MEMBERSHIPS", "WORKSHOPS", "MARKETING", "PARENT_PORTAL"] },
  { label: "Gestión y comunicación", hint: "", keys: ["EXPENSES", "REPORTS", "SUNAT", "STAFF", "WHATSAPP", "AUTOMATIONS"] },
];
const BY_KEY = new Map(MODULES.map((m) => [m.key, m]));
export const MODULE_LABEL = Object.fromEntries(MODULES.map((m) => [m.key, m.label])) as Record<ModuleKey, string>;
export const isModuleKey = (v: unknown): v is ModuleKey => typeof v === "string" && BY_KEY.has(v as ModuleKey);
export const moduleLabel = (k: ModuleKey) => BY_KEY.get(k)!.label;

/**
 * Módulos nuevos que antes del módulo-por-cliente (migración 0019) estaban disponibles para todos. Solo se usa mientras esa migración no está aplicada
 * (ver lib/db/schema.ts): equivale a lo que la migración agrega, salvo REPORTS y AUTOMATIONS, que dependían de banderas del plan.
 */
const LEGACY_ALWAYS: ModuleKey[] = ["RESERVATIONS", "INVENTORY", "EXPENSES", "MARKETING", "PARENT_PORTAL", "STAFF", "REPORTS"];
export function upgradeLegacyModules(keys: Iterable<ModuleKey>, flags: { reportsEnabled?: boolean; automationsEnabled?: boolean } = {}): Set<ModuleKey> {
  const s = new Set(keys);
  for (const k of LEGACY_ALWAYS) if (k !== "REPORTS") s.add(k);
  if (flags.reportsEnabled !== false) s.add("REPORTS");
  if (s.has("DAYCARE")) { s.add("TEACHER_BOARD"); s.add("SUBSCRIPTIONS"); }
  if (flags.automationsEnabled === true && s.has("WHATSAPP")) s.add("AUTOMATIONS");
  return s;
}
let legacyMode = false;
/** Lo activa/desactiva lib/db/schema.ts según la base de datos tenga o no la migración 0019. */
export function setLegacyModulesMode(on: boolean) { legacyMode = on; }
export const isLegacyModulesMode = () => legacyMode;

/**
 * V2-16: «Cuentas», «Carta digital» y «Cocina» pasaron a ser módulos propios (antes iban dentro de Ludoteca y de Cafetería). Las listas guardadas ANTES
 * no los nombran: se HEREDAN de su módulo padre para que ningún cliente ni plan pierda lo que ya tenía. Las listas guardadas desde ahora llevan la marca
 * `EXPLICIT_MODULES` y son exactas (un submódulo desactivado queda desactivado). Así no hace falta migrar datos.
 */
export const EXPLICIT_MODULES = "+V2-16";
const INHERITED: [ModuleKey, ModuleKey][] = [["ACCOUNTS", "PLAYGROUND"], ["MENU", "POS"], ["KITCHEN", "POS"]];
export const isExplicitModuleList = (modules: unknown) => Array.isArray(modules) && modules.includes(EXPLICIT_MODULES);

/** Claves válidas y sin repetir de lo guardado en `Tenant.modules` o `Plan.modules` (Json): lo desconocido se ignora, nunca da acceso. */
export function moduleSet(modules: unknown): Set<ModuleKey> {
  const s = new Set<ModuleKey>(Array.isArray(modules) ? modules.filter(isModuleKey) : []);
  if (Array.isArray(modules) && !isExplicitModuleList(modules)) for (const [child, parent] of INHERITED) if (s.has(parent)) s.add(child);
  return legacyMode && Array.isArray(modules) ? upgradeLegacyModules(s) : s;
}
/** Lo que se GUARDA en `Tenant.modules` / `Plan.modules`: claves en orden estable más la marca de lista explícita. */
export const storedModules = (set: Iterable<ModuleKey>): string[] => [...sortModules(set), EXPLICIT_MODULES];
export const tenantHasModule = (modules: unknown, key: ModuleKey): boolean => moduleSet(modules).has(key);

const list = (a: string[]) => (a.length <= 1 ? (a[0] ?? "") : `${a.slice(0, -1).join(", ")} y ${a.at(-1)}`);
const q = (k: ModuleKey) => `«${moduleLabel(k)}»`;

/** Módulos de los que depende `key` (directos). */
export const requiresOf = (key: ModuleKey): ModuleKey[] => BY_KEY.get(key)?.requires ?? [];
/** Módulos que dependen de `key` (directos). */
export const dependentsOf = (key: ModuleKey): ModuleKey[] => MODULES.filter((m) => m.requires.includes(key)).map((m) => m.key);

/** Dependencias incumplidas en un conjunto: [módulo activo, módulo requerido que falta]. */
export function violations(set: Iterable<ModuleKey>): [ModuleKey, ModuleKey][] {
  const s = new Set(set), out: [ModuleKey, ModuleKey][] = [];
  for (const k of s) for (const r of requiresOf(k)) if (!s.has(r)) out.push([k, r]);
  return out;
}

/**
 * Mensajes claros al pasar de `before` a `after`. Si el módulo que falta se acaba de DESACTIVAR, se explica qué módulos lo necesitan;
 * si el que depende se acaba de ACTIVAR, se pide activar primero el requerido. Lista vacía = el cambio es válido.
 */
export function explainChange(before: Iterable<ModuleKey>, after: Iterable<ModuleKey>): string[] {
  const b = new Set(before), a = new Set(after), msgs: string[] = [];
  const bad = violations(a);
  const removed = new Set<ModuleKey>();
  for (const [dep, missing] of bad) {
    if (b.has(missing)) removed.add(missing);
    else if (!b.has(dep)) msgs.push(`${q(dep)} requiere ${q(missing)}. Activa ${q(missing)} primero.`);
    else msgs.push(`${q(dep)} requiere ${q(missing)}, que no está activo.`);
  }
  for (const m of removed) {
    const needers = bad.filter(([, r]) => r === m).map(([d]) => q(d));
    msgs.push(`No se puede desactivar ${q(m)} mientras ${list(needers)} ${needers.length === 1 ? "esté activo" : "estén activos"}. ${needers.length === 1 ? "Desactívalo" : "Desactívalos"} primero.`);
  }
  return msgs;
}

/** Validación de un conjunto sin estado previo (plantillas, altas, planes). */
export const explainSet = (set: Iterable<ModuleKey>) => explainChange([], set);

/** Orden estable de las claves, para guardar siempre igual. */
export const sortModules = (set: Iterable<ModuleKey>): ModuleKey[] => MODULE_KEYS.filter((k) => new Set(set).has(k));
export function diffModules(before: Iterable<ModuleKey>, after: Iterable<ModuleKey>) {
  const b = new Set(before), a = new Set(after);
  return { enabled: MODULE_KEYS.filter((k) => a.has(k) && !b.has(k)), disabled: MODULE_KEYS.filter((k) => b.has(k) && !a.has(k)) };
}
