// Capacidad y ocupación de la ludoteca (lógica pura, sin BD). El conteo definitivo y atómico lo hace la sentencia SQL de ingreso (lib/playground/checkin.ts);
// aquí se decide qué capacidad rige en cada momento, qué problemas tiene un ingreso y cuáles se pueden autorizar como excepción.
import { limaDate, limaMinutesOfDay } from "@/lib/utils/date";

export type CapacityMode = "STRICT" | "WARN";
export type AgeMode = "STRICT" | "WARN" | "OFF";
export type IssueKind = "GENERAL_FULL" | "ZONE_FULL" | "AGE" | "OUTSIDE_HOURS";
export type CapacitySettings = { mode: CapacityMode; ageMode: AgeMode; alertPercent: number; hours: OpeningHours | null };
export const DEFAULT_CAPACITY_SETTINGS: CapacitySettings = { mode: "STRICT", ageMode: "WARN", alertPercent: 90, hours: null };

/** Horario de atención: por día (0 = lunes … 6 = domingo), una lista de tramos "HH:MM"–"HH:MM". Un día sin tramos está cerrado. */
export type OpeningHours = Record<string, [string, string][]>;
export const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"] as const;

export type ZoneLike = { id: string; name: string; capacity: number; minAgeMonths: number | null; maxAgeMonths: number | null };
export type RuleLike = { zoneId: string | null; weekdayMask: number; startMinute: number; endMinute: number; capacity: number; isActive: boolean };

/** Día de la semana en hora de Lima: 0 = lunes … 6 = domingo. */
export function limaWeekday(d: Date): number {
  const [y, m, day] = limaDate(d).split("-").map(Number);
  return (new Date(Date.UTC(y!, m! - 1, day!)).getUTCDay() + 6) % 7;
}
export const limaMoment = (d: Date) => ({ weekday: limaWeekday(d), minute: limaMinutesOfDay(d) });

export const toMinute = (hhmm: string): number | null => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/**
 * Capacidad vigente: si hay reglas de horario activas que cubren este día y hora (para la zona, o para el aforo general si `zoneId` es null),
 * rige la MENOR de ellas (la más prudente); si no, la capacidad base.
 */
export function effectiveCapacity(base: number, rules: RuleLike[], zoneId: string | null, at: { weekday: number; minute: number }): number {
  const hit = rules.filter((r) => r.isActive && r.zoneId === zoneId && (r.weekdayMask & (1 << at.weekday)) !== 0 && at.minute >= r.startMinute && at.minute < r.endMinute);
  return hit.length ? Math.min(...hit.map((r) => r.capacity)) : base;
}

export function isOpen(hours: OpeningHours | null, at: { weekday: number; minute: number }): boolean {
  if (!hours) return true;
  return (hours[String(at.weekday)] ?? []).some(([a, b]) => { const s = toMinute(a), e = toMinute(b); return s !== null && e !== null && at.minute >= s && at.minute < e; });
}

export function parseHours(json: string | null | undefined): OpeningHours | null {
  if (!json) return null;
  try {
    const o = JSON.parse(json) as unknown;
    if (!o || typeof o !== "object") return null;
    const out: OpeningHours = {};
    for (const d of ["0", "1", "2", "3", "4", "5", "6"]) {
      const v = (o as Record<string, unknown>)[d];
      out[d] = Array.isArray(v) ? v.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && toMinute(String(x[0])) !== null && toMinute(String(x[1])) !== null && toMinute(String(x[0]))! < toMinute(String(x[1]))!).map((x) => [String(x[0]), String(x[1])]) : [];
    }
    return out;
  } catch { return null; }
}

/** Edad en meses cumplidos; null si no se conoce la fecha de nacimiento. */
export function ageMonths(birth: Date | null | undefined, now: Date): number | null {
  if (!birth) return null;
  let m = (now.getUTCFullYear() - birth.getUTCFullYear()) * 12 + (now.getUTCMonth() - birth.getUTCMonth());
  if (now.getUTCDate() < birth.getUTCDate()) m -= 1;
  return Math.max(0, m);
}
export const formatAge = (months: number) => (months >= 24 ? `${Math.floor(months / 12)} años` : `${months} meses`);

export function ageProblem(zone: Pick<ZoneLike, "minAgeMonths" | "maxAgeMonths"> | null, months: number | null): "TOO_YOUNG" | "TOO_OLD" | null {
  if (!zone || months === null) return null;
  if (zone.minAgeMonths !== null && months < zone.minAgeMonths) return "TOO_YOUNG";
  if (zone.maxAgeMonths !== null && months > zone.maxAgeMonths) return "TOO_OLD";
  return null;
}

export type Issue = { kind: IssueKind; message: string; occupancy: number; capacity: number; zoneId: string | null };
export type Admission = { blocking: Issue[]; warnings: Issue[] };

/** Qué problemas tiene el ingreso y cuáles lo impiden (según el modo): lo «bloqueante» solo se salta con una excepción autorizada. */
export function evaluateAdmission(i: {
  settings: CapacitySettings;
  general: { occupancy: number; capacity: number };
  zone?: { zone: ZoneLike; occupancy: number; capacity: number } | null;
  ageMonths: number | null;
  open: boolean;
}): Admission {
  const all: { issue: Issue; strict: boolean }[] = [];
  const s = i.settings;
  if (i.general.occupancy >= i.general.capacity) all.push({ strict: s.mode === "STRICT", issue: { kind: "GENERAL_FULL", message: `Aforo general completo (${i.general.occupancy} de ${i.general.capacity})`, occupancy: i.general.occupancy, capacity: i.general.capacity, zoneId: null } });
  if (i.zone && i.zone.occupancy >= i.zone.capacity) all.push({ strict: s.mode === "STRICT", issue: { kind: "ZONE_FULL", message: `Zona «${i.zone.zone.name}» completa (${i.zone.occupancy} de ${i.zone.capacity})`, occupancy: i.zone.occupancy, capacity: i.zone.capacity, zoneId: i.zone.zone.id } });
  const ap = s.ageMode === "OFF" ? null : ageProblem(i.zone?.zone ?? null, i.ageMonths);
  if (ap && i.zone) all.push({ strict: s.ageMode === "STRICT", issue: { kind: "AGE", message: `Edad fuera del rango de «${i.zone.zone.name}» (${i.ageMonths !== null ? formatAge(i.ageMonths) : "sin dato"}${ap === "TOO_YOUNG" ? ", menor al mínimo" : ", mayor al máximo"})`, occupancy: 0, capacity: 0, zoneId: i.zone.zone.id } });
  if (!i.open) all.push({ strict: s.mode === "STRICT", issue: { kind: "OUTSIDE_HOURS", message: "Fuera del horario de atención", occupancy: 0, capacity: 0, zoneId: null } });
  return { blocking: all.filter((x) => x.strict).map((x) => x.issue), warnings: all.filter((x) => !x.strict).map((x) => x.issue) };
}

export type OccupancyLevel = "OK" | "HIGH" | "FULL";
export function occupancyView(present: number, capacity: number, alertPercent = 90) {
  const percent = capacity > 0 ? Math.round((present / capacity) * 100) : present > 0 ? 100 : 0;
  const level: OccupancyLevel = capacity > 0 && present >= capacity ? "FULL" : percent >= alertPercent ? "HIGH" : "OK";
  return { present, capacity, available: Math.max(0, capacity - present), over: Math.max(0, present - capacity), percent, level };
}

export function parseCapacitySettings(i: { mode: unknown; ageMode: unknown; alertPercent: unknown }): { ok: true; settings: Omit<CapacitySettings, "hours"> } | { ok: false; error: string } {
  const mode = String(i.mode ?? ""), ageMode = String(i.ageMode ?? ""), alertPercent = Number(i.alertPercent);
  if (mode !== "STRICT" && mode !== "WARN") return { ok: false, error: "Elige si el límite de aforo es estricto o solo advierte" };
  if (ageMode !== "STRICT" && ageMode !== "WARN" && ageMode !== "OFF") return { ok: false, error: "Elige cómo se controla la edad" };
  if (!Number.isInteger(alertPercent) || alertPercent < 1 || alertPercent > 100) return { ok: false, error: "El umbral de alerta debe ser de 1 a 100 %" };
  return { ok: true, settings: { mode, ageMode, alertPercent } };
}

export function parseZone(i: { name: unknown; kind: unknown; capacity: unknown; minAgeMonths: unknown; maxAgeMonths: unknown }): { ok: true; zone: { name: string; kind: "AREA" | "ACTIVITY"; capacity: number; minAgeMonths: number | null; maxAgeMonths: number | null } } | { ok: false; error: string } {
  const name = String(i.name ?? "").trim(), kind = String(i.kind ?? "AREA"), capacity = Number(i.capacity);
  if (name.length < 1 || name.length > 60) return { ok: false, error: "El nombre debe tener de 1 a 60 caracteres" };
  if (kind !== "AREA" && kind !== "ACTIVITY") return { ok: false, error: "Tipo de zona no válido" };
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > 1000) return { ok: false, error: "La capacidad debe ser un entero de 0 a 1000" };
  const age = (v: unknown): number | null | "bad" => { const s = String(v ?? "").trim(); if (s === "") return null; const n = Number(s); return Number.isInteger(n) && n >= 0 && n <= 240 ? n : "bad"; };
  const min = age(i.minAgeMonths), max = age(i.maxAgeMonths);
  if (min === "bad" || max === "bad") return { ok: false, error: "Las edades van en meses, de 0 a 240" };
  if (min !== null && max !== null && min > max) return { ok: false, error: "La edad mínima no puede superar a la máxima" };
  return { ok: true, zone: { name, kind, capacity, minAgeMonths: min, maxAgeMonths: max } };
}

export function parseRule(i: { label: unknown; zoneId: unknown; days: unknown; start: unknown; end: unknown; capacity: unknown }): { ok: true; rule: { label: string; zoneId: string | null; weekdayMask: number; startMinute: number; endMinute: number; capacity: number } } | { ok: false; error: string } {
  const label = String(i.label ?? "").trim(), capacity = Number(i.capacity);
  if (label.length < 1 || label.length > 60) return { ok: false, error: "Ponle un nombre a la regla (hasta 60 caracteres)" };
  const days = (Array.isArray(i.days) ? i.days : [i.days]).map(String).filter((d) => /^[0-6]$/.test(d));
  const weekdayMask = days.reduce((m, d) => m | (1 << Number(d)), 0);
  if (weekdayMask === 0) return { ok: false, error: "Elige al menos un día" };
  const s = toMinute(String(i.start ?? "")), e = String(i.end ?? "") === "24:00" ? 1440 : toMinute(String(i.end ?? ""));
  if (s === null || e === null || s >= e) return { ok: false, error: "El horario no es válido (la hora de inicio debe ser anterior a la de fin)" };
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > 1000) return { ok: false, error: "La capacidad debe ser un entero de 0 a 1000" };
  const zoneId = String(i.zoneId ?? "").trim();
  return { ok: true, rule: { label, zoneId: zoneId || null, weekdayMask, startMinute: s, endMinute: e, capacity } };
}
