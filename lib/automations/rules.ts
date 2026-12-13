import { tenantHasModule, type ModuleKey } from "@/lib/plans/modules";
import { addDays, weekday } from "@/lib/reservations/calendar";

/**
 * Fase 5: catálogo de automatizaciones (lógica PURA, sin base de datos, para poder probarla).
 *
 * Restricción de Vercel Hobby: los cron jobs solo pueden correr UNA vez al día y con precisión de ±59 min. Por eso:
 *  - EVENT: se dispara al ocurrir el hecho (ingreso/salida), sin cron.
 *  - MORNING / EVENING: dos cron diarios (/api/cron/automations/morning y /evening). Ninguna regla depende de un minuto exacto.
 *  - FREQUENT: necesita frecuencia de minutos (alerta «faltan 5 minutos»). NO va en vercel.json de Hobby; el endpoint
 *    /api/cron/time-alerts (protegido con CRON_SECRET) queda listo para Vercel Pro o para invocarlo desde fuera.
 */
export type RuleKey = "ENTRY_EXIT_NOTICE" | "DAILY_PARENT_REPORT" | "TUITION_REMINDER" | "BIRTHDAY_GREETING" | "POST_EVENT_SURVEY" | "WEEKLY_OWNER_REPORT" | "TIME_ALERT"
  | "PICKUP_DENIED_ALERT" | "INCIDENT_ALERT" | "INCIDENT_PARENT_NOTICE";
/** MANUAL: la dispara una persona con un botón (no corre sola); el interruptor de la regla habilita el botón. */
export type Trigger = "EVENT" | "MORNING" | "EVENING" | "FREQUENT" | "MANUAL";
export type Slot = "morning" | "evening";

export type ParamDef =
  | { name: string; label: string; type: "bool"; default: boolean; help?: string }
  | { name: string; label: string; type: "int"; default: number; min: number; max: number; help?: string }
  | { name: string; label: string; type: "text"; default: string; maxLength: number; help?: string; pattern?: "url" | "phone" }
  | { name: string; label: string; type: "select"; default: string; options: { value: string; label: string }[]; help?: string };

export type RuleDef = {
  key: RuleKey; label: string; description: string;
  trigger: Trigger;
  /** Texto para el propietario: cuándo se ejecuta en el plan actual. */
  when: string;
  /** Módulos del establecimiento que necesita la regla (además de Automatizaciones + WhatsApp, o solo Automatizaciones si es por correo). */
  modules: ModuleKey[];
  channel: "WHATSAPP" | "EMAIL";
  /** Quién recibe el aviso (se muestra tal cual en /settings/automations). */
  audience: string;
  /** Variables de la plantilla de Meta, en orden ({{1}}, {{2}}…). Vacío = no usa plantilla (correo). */
  templateVars: string[];
  params: ParamDef[];
  /** Ejemplo del texto cuando no hay plantilla (solo llega dentro de la ventana de 24 h de WhatsApp). */
  example: string;
  /** Migración que crea lo que necesita la regla (se comprueba con la base real: sin ella la regla no se puede encender). */
  needsMigration?: "0022_pickup_incidents";
};

export const RULES: RuleDef[] = [
  {
    key: "ENTRY_EXIT_NOTICE", label: "Aviso de ingreso y salida", trigger: "EVENT", channel: "WHATSAPP", modules: [],
    description: "Avisa al apoderado cuando su hijo ingresa o sale de la ludoteca o de la guardería.",
    when: "Al registrar el ingreso o la salida (no usa cron).",
    audience: "Los apoderados registrados del menor que tengan teléfono (máximo 2). Es un aviso operativo del servicio contratado.",
    templateVars: ["Nombre del apoderado", "Nombre del menor", "ingresó / salió", "Hora (HH:mm)", "Nombre del establecimiento"],
    params: [
      { name: "onEntry", label: "Avisar el ingreso", type: "bool", default: true },
      { name: "onExit", label: "Avisar la salida", type: "bool", default: true },
    ],
    example: "Hola {apoderado}, {menor} ingresó a {establecimiento} a las 08:05.",
  },
  {
    key: "DAILY_PARENT_REPORT", label: "Reporte diario de guardería", trigger: "EVENING", channel: "WHATSAPP", modules: ["DAYCARE"],
    description: "Resume el día del menor en la guardería (comidas, siestas, higiene, ánimo e incidencias).",
    when: "Cron diario de la tarde (22:00 UTC = 17:00 en Lima, con hasta 1 hora de variación en Vercel Hobby).",
    audience: "Los apoderados con teléfono (máximo 2) de cada menor que asistió hoy. Solo incluye registros marcados como visibles para los padres.",
    templateVars: ["Nombre del apoderado", "Nombre del menor", "Resumen del día", "Nombre del establecimiento"],
    params: [],
    example: "Hola {apoderado}, resumen de hoy de {menor}: comidas 3, siestas 1 (60 min), pañales 2, ánimo: feliz.",
  },
  {
    key: "TUITION_REMINDER", label: "Recordatorio de mensualidad", trigger: "MORNING", channel: "WHATSAPP", modules: ["DAYCARE", "SUBSCRIPTIONS"],
    description: "Recuerda la mensualidad de guardería antes del vencimiento, el día que vence y cuando ya venció.",
    when: "Cron diario de la mañana (12:00 UTC = 07:00 en Lima, con hasta 1 hora de variación).",
    audience: "Los apoderados con teléfono (máximo 2) del menor con la mensualidad pendiente. Un solo aviso por mensualidad y momento.",
    templateVars: ["Nombre del apoderado", "Nombre del menor", "Periodo (p. ej. diciembre de 2026)", "Monto (S/)", "Fecha de vencimiento", "Situación (vence en 3 días / vence hoy / venció hace 3 días)"],
    params: [
      { name: "daysBefore", label: "Avisar con cuántos días de anticipación (0 = no avisar antes)", type: "int", default: 3, min: 0, max: 15 },
      { name: "onDue", label: "Avisar el día del vencimiento", type: "bool", default: true },
      { name: "overdueAfterDays", label: "Avisar cuántos días después de vencer (0 = no avisar)", type: "int", default: 3, min: 0, max: 30 },
    ],
    example: "Hola {apoderado}, la mensualidad de {menor} (diciembre de 2026) por S/ 450.00 vence en 3 días (15/12/2026).",
  },
  {
    key: "BIRTHDAY_GREETING", label: "Saludo de cumpleaños", trigger: "MORNING", channel: "WHATSAPP", modules: ["MARKETING"],
    description: "Saluda al apoderado por el cumpleaños de su hijo.",
    when: "Cron diario de la mañana (12:00 UTC = 07:00 en Lima, con hasta 1 hora de variación).",
    audience: "Solo apoderados con teléfono que dieron su consentimiento de marketing y no lo revocaron (es un mensaje comercial).",
    templateVars: ["Nombre del apoderado", "Nombre del menor", "Nombre del establecimiento"],
    params: [],
    example: "Hola {apoderado}, ¡{menor} cumple años hoy! Desde {establecimiento} le deseamos un día muy feliz.",
  },
  {
    key: "POST_EVENT_SURVEY", label: "Encuesta después del evento", trigger: "MORNING", channel: "WHATSAPP", modules: ["RESERVATIONS", "MARKETING"],
    description: "Pide la opinión del cliente el día siguiente de una reserva completada.",
    when: "Cron diario de la mañana (12:00 UTC = 07:00 en Lima, con hasta 1 hora de variación).",
    audience: "Solo apoderados con teléfono y consentimiento de marketing vigente, vinculados a la reserva por el menor o por el teléfono de contacto.",
    templateVars: ["Nombre del contacto", "Servicio (p. ej. Cumpleaños)", "Nombre del establecimiento", "Enlace de la encuesta (o «responde a este mensaje»)"],
    params: [
      { name: "surveyUrl", label: "Enlace de la encuesta (opcional; vacío = pedir que respondan al mensaje)", type: "text", default: "", maxLength: 300, pattern: "url" },
    ],
    example: "Hola {contacto}, gracias por celebrar su Cumpleaños en {establecimiento}. ¿Cómo estuvo todo? Responde a este mensaje.",
  },
  {
    key: "WEEKLY_OWNER_REPORT", label: "Reporte semanal al propietario", trigger: "MORNING", channel: "EMAIL", modules: ["REPORTS"],
    description: "Envía por correo el resumen de la semana anterior: ingresos, gastos, utilidad y cuentas por cobrar.",
    when: "Los lunes, dentro del cron diario de la mañana (semana anterior de lunes a domingo, hora de Lima).",
    audience: "Los usuarios con rol Propietario de este establecimiento, al correo con el que ingresan. Requiere el correo transaccional configurado (Resend).",
    templateVars: [],
    params: [],
    example: "Asunto: Resumen semanal de {establecimiento} (2026-12-07 al 2026-12-13).",
  },
  {
    key: "TIME_ALERT", label: "Alerta «faltan 5 minutos» en ludoteca", trigger: "FREQUENT", channel: "WHATSAPP", modules: ["PLAYGROUND"],
    description: "Avisa cuando a una sesión abierta de ludoteca le quedan pocos minutos.",
    when: "NO corre en Vercel Hobby (solo admite tareas diarias). El endpoint /api/cron/time-alerts está listo para Vercel Pro (cada 5 minutos) o para invocarlo desde fuera con el CRON_SECRET. Mientras tanto, el semáforo de la pantalla en vivo sigue avisando en pantalla.",
    audience: "A elección: el apoderado del menor (teléfono + plantilla; mensaje operativo) o un aviso interno al teléfono del equipo (por omisión, el del propietario en la configuración de WhatsApp).",
    templateVars: ["Destinatario (apoderado o «equipo»)", "Nombre del menor", "Minutos restantes", "Pulsera", "Nombre del establecimiento"],
    params: [
      { name: "recipient", label: "Quién recibe el aviso", type: "select", default: "GUARDIAN", options: [{ value: "GUARDIAN", label: "El apoderado del menor" }, { value: "INTERNAL", label: "Aviso interno al equipo" }] },
      { name: "internalPhone", label: "Teléfono del equipo (solo aviso interno; vacío = teléfono del propietario de la configuración de WhatsApp)", type: "text", default: "", maxLength: 20, pattern: "phone" },
      { name: "windowMinutes", label: "Avisar cuando falten (minutos)", type: "int", default: 5, min: 1, max: 15 },
    ],
    example: "Hola {destinatario}, a {menor} (pulsera 12) le quedan 5 min en {establecimiento}.",
  },
  {
    key: "PICKUP_DENIED_ALERT", label: "Alerta de retiro denegado", trigger: "EVENT", channel: "WHATSAPP", modules: [], needsMigration: "0022_pickup_incidents",
    description: "Avisa al propietario cuando el personal registra un intento de retiro no autorizado (o con documento que no coincide).",
    when: "Al registrar el intento denegado (no usa cron).",
    audience: "El propietario: se envía al «teléfono del propietario» de la configuración de WhatsApp. No se avisa a ningún apoderado.",
    templateVars: ["Nombre del establecimiento", "Nombre del menor (primer nombre)", "Persona que intentó retirar", "Hora (HH:mm)"],
    params: [],
    example: "Alerta en {establecimiento}: se denegó el retiro de {menor} a {persona} a las 17:05. Revisa la bitácora de retiros.",
  },
  {
    key: "INCIDENT_ALERT", label: "Alerta de incidencia al propietario", trigger: "EVENT", channel: "WHATSAPP", modules: [], needsMigration: "0022_pickup_incidents",
    description: "Avisa al propietario cuando se registra una incidencia de la gravedad elegida o mayor.",
    when: "Al registrar la incidencia (no usa cron).",
    audience: "El propietario: se envía al «teléfono del propietario» de la configuración de WhatsApp. No incluye la descripción de la incidencia (queda en el sistema).",
    templateVars: ["Nombre del establecimiento", "Nombre del menor (primer nombre)", "Tipo de incidencia", "Gravedad"],
    params: [{ name: "minSeverity", label: "Avisar desde la gravedad", type: "select", default: "HIGH", options: [{ value: "MEDIUM", label: "Media o grave" }, { value: "HIGH", label: "Solo grave" }] }],
    example: "Alerta en {establecimiento}: incidencia {tipo} grave de {menor}. Revisa Incidencias.",
  },
  {
    key: "INCIDENT_PARENT_NOTICE", label: "Aviso de incidencia al apoderado", trigger: "MANUAL", channel: "WHATSAPP", modules: [], needsMigration: "0022_pickup_incidents",
    description: "Habilita el botón «Avisar por WhatsApp» en Incidencias y deja registrado quién avisó y cuándo.",
    when: "Solo cuando una persona del equipo pulsa el botón (no corre sola).",
    audience: "Los apoderados con teléfono (máximo 2) del menor de esa incidencia. El mensaje NO cuenta lo ocurrido: invita a consultar el portal o llamar al centro.",
    templateVars: ["Nombre del apoderado", "Nombre del menor (primer nombre)", "Tipo de incidencia", "Nombre del establecimiento"],
    params: [],
    example: "Hola {apoderado}, hubo una incidencia ({tipo}) con {menor} en {establecimiento}. Te contamos los detalles por llamada o en el portal.",
  },
];

export const RULE_KEYS = RULES.map((r) => r.key) as RuleKey[];
export const isRuleKey = (v: unknown): v is RuleKey => typeof v === "string" && (RULE_KEYS as string[]).includes(v);
export const ruleDef = (k: RuleKey) => RULES.find((r) => r.key === k)!;
export const rulesForSlot = (slot: Slot) => RULES.filter((r) => r.trigger === (slot === "morning" ? "MORNING" : "EVENING"));

export type Params = Record<string, boolean | number | string>;
export const defaultParams = (k: RuleKey): Params => Object.fromEntries(ruleDef(k).params.map((p) => [p.name, p.default]));

const URL_RE = /^https:\/\/[^\s<>"']{3,290}$/i;
const PHONE_RE = /^[+()\d\s-]{6,20}$/;

/**
 * Valida y completa los parámetros de una regla con sus valores por omisión. Lo que no es de la regla se descarta (no se guarda basura).
 * Devuelve el primer error en español si algún valor no es válido.
 */
export function normalizeParams(k: RuleKey, input: Record<string, unknown> | null | undefined): { ok: true; params: Params } | { ok: false; error: string } {
  const out: Params = {};
  for (const p of ruleDef(k).params) {
    const raw = input?.[p.name];
    const has = raw !== undefined && raw !== null && raw !== "";
    if (p.type === "bool") { out[p.name] = has ? (raw === true || raw === "true" || raw === "on" || raw === "1") : (input && p.name in input ? false : p.default); continue; }
    if (p.type === "int") {
      const n = has ? Number(raw) : p.default;
      if (!Number.isInteger(n) || n < p.min || n > p.max) return { ok: false, error: `«${p.label}»: indica un número entero entre ${p.min} y ${p.max}` };
      out[p.name] = n; continue;
    }
    if (p.type === "select") {
      const v = has ? String(raw) : p.default;
      if (!p.options.some((o) => o.value === v)) return { ok: false, error: `«${p.label}»: opción no válida` };
      out[p.name] = v; continue;
    }
    const v = has ? String(raw).trim() : p.default;
    if (v.length > p.maxLength) return { ok: false, error: `«${p.label}»: máximo ${p.maxLength} caracteres` };
    if (v && p.pattern === "url" && !URL_RE.test(v)) return { ok: false, error: `«${p.label}»: usa un enlace que empiece con https://` };
    if (v && p.pattern === "phone" && !PHONE_RE.test(v)) return { ok: false, error: `«${p.label}»: teléfono no válido` };
    out[p.name] = v;
  }
  return { ok: true, params: out };
}

/** Parámetros guardados (JSON de la base) con los valores por omisión; ante datos corruptos vuelve a los valores por omisión. */
export function paramsOf(k: RuleKey, stored: unknown): Params {
  const r = normalizeParams(k, stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : null);
  return r.ok ? r.params : defaultParams(k);
}

/** Nombre de plantilla de Meta: minúsculas, números y guion bajo (el formato que acepta Meta). Vacío = sin plantilla. */
export function normalizeTemplateName(v: unknown): { ok: true; name: string | null } | { ok: false; error: string } {
  const s = String(v ?? "").trim();
  if (!s) return { ok: true, name: null };
  return /^[a-z0-9_]{1,512}$/.test(s) ? { ok: true, name: s } : { ok: false, error: "El nombre de la plantilla solo admite minúsculas, números y guion bajo (como en Meta)" };
}

// ---------- Ventanas de fechas (todas en hora de Lima, fechas YYYY-MM-DD) ----------

/** Lunes (en Lima) → el reporte semanal cubre la semana anterior, de lunes a domingo. */
export function weeklyWindow(todayLima: string): { from: string; to: string } | null {
  if (weekday(todayLima) !== 0) return null;
  return { from: addDays(todayLima, -7), to: addDays(todayLima, -1) };
}

/** ¿Cumple años el ____ de «birth» en la fecha dada? El 29 de febrero se celebra el 28 en los años no bisiestos. */
export function isBirthdayOn(birth: Date, todayLima: string): boolean {
  const bm = birth.getUTCMonth() + 1, bd = birth.getUTCDate();
  const [y, m, d] = [Number(todayLima.slice(0, 4)), Number(todayLima.slice(5, 7)), Number(todayLima.slice(8, 10))];
  if (bm === 2 && bd === 29) {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return leap ? m === 2 && d === 29 : m === 2 && d === 28;
  }
  return bm === m && bd === d;
}

export type TuitionKind = "BEFORE" | "DUE" | "OVERDUE";
/** Fechas de vencimiento que hay que avisar hoy, según los parámetros (se buscan las mensualidades pendientes con esos vencimientos). */
export function tuitionTargets(todayLima: string, p: { daysBefore: number; onDue: boolean; overdueAfterDays: number }): { kind: TuitionKind; dueDate: string; offset: number }[] {
  const out: { kind: TuitionKind; dueDate: string; offset: number }[] = [];
  if (p.daysBefore > 0) out.push({ kind: "BEFORE", dueDate: addDays(todayLima, p.daysBefore), offset: p.daysBefore });
  if (p.onDue) out.push({ kind: "DUE", dueDate: todayLima, offset: 0 });
  if (p.overdueAfterDays > 0) out.push({ kind: "OVERDUE", dueDate: addDays(todayLima, -p.overdueAfterDays), offset: p.overdueAfterDays });
  return out;
}

export function tuitionSituation(kind: TuitionKind, offset: number): string {
  if (kind === "DUE") return "vence hoy";
  const d = `${offset} ${offset === 1 ? "día" : "días"}`;
  return kind === "BEFORE" ? `vence en ${d}` : `venció hace ${d}`;
}

/** A una sesión abierta le faltan entre 0 (exclusive) y «windowMinutes» minutos. Un tiempo ya excedido NO es «faltan 5 minutos». */
export function timeAlertDue(s: { checkInAt: Date; contractedMinutes: number }, now: Date, windowMinutes: number): { due: boolean; minutesLeft: number } {
  const remaining = s.contractedMinutes * 60_000 - Math.max(0, now.getTime() - s.checkInAt.getTime());
  return { due: remaining > 0 && remaining <= windowMinutes * 60_000, minutesLeft: Math.max(1, Math.ceil(remaining / 60_000)) };
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** «2026-12» → «diciembre de 2026». */
export function periodLabel(period: string): string {
  const m = Number(period.slice(5, 7));
  return m >= 1 && m <= 12 ? `${MONTHS[m - 1]} de ${period.slice(0, 4)}` : period;
}
/** «2026-12-15» → «15/12/2026». */
export const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

// ---------- Resumen del día para el reporte a padres ----------
export type DayLog = { kind: "MEAL" | "NAP" | "DIAPER" | "HYGIENE" | "MOOD" | "NOTE"; subtype?: string | null; occurredAt: Date; endedAt?: Date | null };
const MOOD_LABEL: Record<string, string> = { HAPPY: "feliz", CALM: "tranquilo", TIRED: "cansado", UPSET: "molesto", SICK: "con malestar" };

/** Una sola línea (las variables de plantilla no admiten saltos de línea). NO incluye notas libres ni detalle médico: el detalle está en el portal. */
export function daySummary(logs: DayLog[], incidentCount: number): string {
  const meals = logs.filter((l) => l.kind === "MEAL").length;
  const naps = logs.filter((l) => l.kind === "NAP");
  const napMin = naps.reduce((n, l) => n + (l.endedAt ? Math.max(1, Math.round((l.endedAt.getTime() - l.occurredAt.getTime()) / 60_000)) : 0), 0);
  const diapers = logs.filter((l) => l.kind === "DIAPER").length;
  const hygiene = logs.filter((l) => l.kind === "HYGIENE").length;
  const moods = logs.filter((l) => l.kind === "MOOD").sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const lastMood = moods.at(-1)?.subtype ? MOOD_LABEL[moods.at(-1)!.subtype!] : undefined;
  const parts = [
    `comidas ${meals}`,
    `siestas ${naps.length}${napMin > 0 ? ` (${napMin} min)` : ""}`,
    `pañales ${diapers}`,
    ...(hygiene > 0 ? [`higiene ${hygiene}`] : []),
    ...(lastMood ? [`ánimo: ${lastMood}`] : []),
    ...(incidentCount > 0 ? [`incidencias ${incidentCount} (detalle en el portal)`] : []),
  ];
  return parts.join(", ");
}

/** Primer nombre, para no repartir el nombre completo de un menor en cada mensaje. */
export const firstName = (full: string) => (full.trim().split(/\s+/)[0] ?? "").slice(0, 40);

/** ¿El establecimiento puede usar la regla? Exige Automatizaciones (que a su vez requiere WhatsApp) y los módulos propios de la regla. */
export function ruleAvailable(tenantModules: unknown, def: RuleDef): boolean {
  return tenantHasModule(tenantModules, "AUTOMATIONS") && tenantHasModule(tenantModules, "WHATSAPP") && def.modules.every((m) => tenantHasModule(tenantModules, m));
}
