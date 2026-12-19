import { MODULES, explainSet, sortModules, type ModuleKey } from "./modules";

/** Plantillas de módulos por tipo de negocio (Fase 3). «Personalizado» no cambia nada: se elige módulo por módulo. */
export type TemplateKey = "LUDOTECA" | "GUARDERIA" | "LUDOTECA_GUARDERIA" | "LUDOTECA_EVENTOS" | "LUDOTECA_CAFETERIA" | "CUSTOM";

const BASE: ModuleKey[] = ["INVENTORY", "EXPENSES", "REPORTS", "STAFF"];
const LUDOTECA: ModuleKey[] = ["PLAYGROUND", "ACCOUNTS", ...BASE];
const GUARDERIA: ModuleKey[] = ["DAYCARE", "TEACHER_BOARD", "SUBSCRIPTIONS", "PARENT_PORTAL", ...BASE];

export const TEMPLATES: { key: TemplateKey; label: string; description: string; modules: ModuleKey[] | null }[] = [
  { key: "LUDOTECA", label: "Solo ludoteca", description: "Ludoteca con inventario, gastos, reportes y trabajadores.", modules: LUDOTECA },
  { key: "GUARDERIA", label: "Solo guardería", description: "Guardería con pizarra, mensualidades y portal de padres, más inventario, gastos, reportes y trabajadores.", modules: GUARDERIA },
  { key: "LUDOTECA_GUARDERIA", label: "Ludoteca + guardería", description: "Todo lo anterior junto.", modules: [...new Set<ModuleKey>([...LUDOTECA, ...GUARDERIA])] },
  { key: "LUDOTECA_EVENTOS", label: "Ludoteca + eventos", description: "Ludoteca con reservas y eventos, marketing, inventario, gastos, reportes y trabajadores.", modules: [...LUDOTECA, "RESERVATIONS", "MARKETING"] },
  { key: "LUDOTECA_CAFETERIA", label: "Ludoteca + cafetería", description: "Ludoteca con cafetería: mesas, comandas, cocina, reservas y eventos, marketing, inventario, gastos, reportes y trabajadores.", modules: [...LUDOTECA, "POS", "MENU", "KITCHEN", "RESERVATIONS", "MARKETING"] },
  { key: "CUSTOM", label: "Personalizado", description: "Eliges módulo por módulo.", modules: null },
];

/** Módulos de una plantilla en orden estable (null para «Personalizado»). */
export function templateModules(key: TemplateKey): ModuleKey[] | null {
  const t = TEMPLATES.find((x) => x.key === key);
  return t?.modules ? sortModules(t.modules) : null;
}
export const isTemplateKey = (v: unknown): v is TemplateKey => TEMPLATES.some((t) => t.key === v);

/** Plantilla cuyo conjunto de módulos coincide exactamente con el actual; «Personalizado» si ninguna. */
export function matchTemplate(modules: Iterable<ModuleKey>): TemplateKey {
  const s = sortModules(modules).join(",");
  return TEMPLATES.find((t) => t.modules && sortModules(t.modules).join(",") === s)?.key ?? "CUSTOM";
}

// Autocomprobación en tiempo de carga de las pruebas: toda plantilla debe cumplir las dependencias.
export const templateErrors = () => TEMPLATES.flatMap((t) => (t.modules ? explainSet(t.modules).map((m) => `${t.label}: ${m}`) : []));
export const ALL_MODULE_KEYS_IN_TEMPLATES = () => new Set(TEMPLATES.flatMap((t) => t.modules ?? []));
export const MODULE_COUNT = MODULES.length;
