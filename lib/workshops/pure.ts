/** Talleres (V2-5). Lógica PURA, sin base de datos. Fechas YYYY-MM-DD y horas HH:MM, hora de Lima. */
export const CATEGORIES = ["ARTE", "PINTURA", "MUSICA", "LECTURA", "CIENCIA", "ROBOTICA", "MANUALIDADES", "PSICOMOTRICIDAD", "CREATIVIDAD", "JUEGOS", "OTRO"] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABEL: Record<Category, string> = { ARTE: "Arte", PINTURA: "Pintura", MUSICA: "Música", LECTURA: "Lectura", CIENCIA: "Ciencia", ROBOTICA: "Robótica", MANUALIDADES: "Manualidades", PSICOMOTRICIDAD: "Psicomotricidad", CREATIVIDAD: "Creatividad", JUEGOS: "Juegos didácticos", OTRO: "Otro" };
export const STATUSES = ["ACTIVE", "PAUSED", "ARCHIVED"] as const;
export const STATUS_LABEL = { ACTIVE: "Activo", PAUSED: "En pausa", ARCHIVED: "Archivado" } as const;
export const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
export const ATT_LABEL = { PRESENT: "Asistió", ABSENT: "Faltó", EXCUSED: "Justificada" } as const;
export const ENROLL_LABEL = { ACTIVE: "Inscrito", WAITLIST: "En lista de espera", CANCELLED: "Cancelado", COMPLETED: "Terminó" } as const;
export const PAY_LABEL = { PENDING: "Pago pendiente", PAID: "Pagado", WAIVED: "Sin costo" } as const;

const text = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max) || null;
const cents = (v: unknown): number | null => { const t = String(v ?? "").trim().replace(",", "."); if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null; const [i, d = ""] = t.split("."); return Number(i) * 100 + Number(d.padEnd(2, "0")); };
/** Edad en años (con decimales de 1/12) → meses. «2» → 24; «1.5» → 18. */
const yearsToMonths = (v: unknown): { ok: true; n: number | null } | { ok: false } => { const t = String(v ?? "").trim().replace(",", "."); if (t === "") return { ok: true, n: null }; const y = Number(t); return Number.isFinite(y) && y >= 0 && y <= 18 ? { ok: true, n: Math.round(y * 12) } : { ok: false }; };

export type WorkshopData = { name: string; description: string | null; category: Category; minAgeMonths: number | null; maxAgeMonths: number | null; objectives: string | null; responsibleName: string | null; responsibleUserId: string | null; capacity: number; durationMinutes: number; priceCents: number; dropInPriceCents: number | null; materials: string | null };
export function validateWorkshop(i: Record<string, unknown>): { ok: true; data: WorkshopData } | { ok: false; error: string } {
  const name = text(i.name, 80);
  if (!name) return { ok: false, error: "El nombre del taller es obligatorio (hasta 80 caracteres)" };
  const category = String(i.category ?? "OTRO") as Category;
  if (!(CATEGORIES as readonly string[]).includes(category)) return { ok: false, error: "Categoría no válida" };
  const min = yearsToMonths(i.minAgeYears), max = yearsToMonths(i.maxAgeYears);
  if (!min.ok || !max.ok) return { ok: false, error: "Edad recomendada: años de 0 a 18 (puede tener decimales, p. ej. 2.5)" };
  if (min.n !== null && max.n !== null && min.n > max.n) return { ok: false, error: "La edad mínima no puede superar a la máxima" };
  const capacity = Number(String(i.capacity ?? "").trim());
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) return { ok: false, error: "Cupos: de 1 a 500" };
  const duration = Number(String(i.durationMinutes ?? "").trim());
  if (!Number.isInteger(duration) || duration < 5 || duration > 600) return { ok: false, error: "Duración: de 5 a 600 minutos" };
  const price = cents(i.price ?? "0");
  if (price === null) return { ok: false, error: "Precio inválido (máx. 2 decimales)" };
  const dropRaw = String(i.dropInPrice ?? "").trim();
  const drop = dropRaw === "" ? { ok: true as const, v: null } : { ok: true as const, v: cents(dropRaw) };
  if (drop.v === null && dropRaw !== "") return { ok: false, error: "Precio de visita suelta inválido (máx. 2 decimales)" };
  return { ok: true, data: { name, description: text(i.description, 1000), category, minAgeMonths: min.n, maxAgeMonths: max.n, objectives: text(i.objectives, 1000), responsibleName: text(i.responsibleName, 80), responsibleUserId: text(i.responsibleUserId, 64), capacity, durationMinutes: duration, priceCents: price, dropInPriceCents: drop.v, materials: text(i.materials, 500) } };
}

export const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;
export const addMinutes = (time: string, mins: number): string | null => { const [h, m] = time.split(":").map(Number); const t = h! * 60 + m! + mins; return t < 24 * 60 ? `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}` : null; };
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

export function validateSlot(weekday: unknown, startTime: unknown): { ok: true; weekday: number; startTime: string } | { ok: false; error: string } {
  const w = Number(weekday), t = String(startTime ?? "").trim();
  if (!Number.isInteger(w) || w < 0 || w > 6) return { ok: false, error: "Día de la semana no válido" };
  if (!isTime(t)) return { ok: false, error: "Hora de inicio no válida (HH:MM)" };
  return { ok: true, weekday: w, startTime: t };
}

/** Fechas de las próximas `weeks` semanas desde `from` (incluido) para cada horario semanal, sin pasar del límite del día (la sesión debe terminar antes de las 24:00). */
export function planSessions(slots: { weekday: number; startTime: string }[], from: string, weeks: number, durationMinutes: number): { date: string; startTime: string; endTime: string }[] {
  const out: { date: string; startTime: string; endTime: string }[] = [];
  const days = Math.max(1, Math.min(26, weeks)) * 7;
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i), wd = weekdayOf(d);
    for (const s of slots) { if (s.weekday !== wd) continue; const end = addMinutes(s.startTime, durationMinutes); if (end) out.push({ date: d, startTime: s.startTime, endTime: end }); }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
}

/** Edad en meses a una fecha. */
export function ageMonths(birth: Date, onDate: Date): number { let m = (onDate.getUTCFullYear() - birth.getUTCFullYear()) * 12 + (onDate.getUTCMonth() - birth.getUTCMonth()); if (onDate.getUTCDate() < birth.getUTCDate()) m--; return Math.max(0, m); }
/** ¿La edad está dentro del rango recomendado? (null = sin dato o sin rango → se considera dentro) */
export function ageFit(ageM: number | null, min: number | null, max: number | null): "OK" | "BELOW" | "ABOVE" { if (ageM === null) return "OK"; if (min !== null && ageM < min) return "BELOW"; if (max !== null && ageM > max) return "ABOVE"; return "OK"; }
export const ageRangeLabel = (min: number | null, max: number | null) => (min === null && max === null ? "Todas las edades" : `${min !== null ? `${(min / 12).toFixed(min % 12 ? 1 : 0)}` : "0"} a ${max !== null ? `${(max / 12).toFixed(max % 12 ? 1 : 0)}` : "más"} años`);

export const sessionLabel = (s: { date: string; startTime: string; endTime: string }) => `${s.date} ${s.startTime}–${s.endTime}`;
/** Cupos disponibles de una sesión: capacidad − inscritos activos − visitas sueltas. */
export const seatsLeft = (capacity: number, enrolled: number, dropIns: number) => Math.max(0, capacity - enrolled - dropIns);

export function validateProgress(i: { rating: unknown; note: unknown }): { ok: true; rating: number | null; note: string } | { ok: false; error: string } {
  const note = String(i.note ?? "").trim().replace(/\s+/g, " ");
  if (note.length < 3 || note.length > 1000) return { ok: false, error: "La nota debe tener de 3 a 1000 caracteres" };
  const r = String(i.rating ?? "").trim();
  if (r === "") return { ok: true, rating: null, note };
  const n = Number(r);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? { ok: true, rating: n, note } : { ok: false, error: "La calificación es de 1 a 5" };
}
