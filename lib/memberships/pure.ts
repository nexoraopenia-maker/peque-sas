/**
 * Membresías y paquetes (V2-4). Lógica PURA, sin base de datos. Importes en céntimos enteros; fechas YYYY-MM-DD (hora de Lima).
 * Un plan puede dar: visitas incluidas, minutos (bolsa de horas), tope de minutos por visita, crédito para productos, un descuento y restricciones por día.
 * Un valor NULL significa «sin límite» en ese concepto (p. ej. visitas ilimitadas durante el periodo).
 */
export const PLAN_KINDS = ["WEEKLY", "MONTHLY", "FAMILY", "PREMIUM", "HOURS", "VISITS", "COMBO", "CUSTOM"] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export const PLAN_KIND_LABEL: Record<PlanKind, string> = { WEEKLY: "Semanal", MONTHLY: "Mensual", FAMILY: "Familiar", PREMIUM: "Premium", HOURS: "Paquete de horas", VISITS: "Paquete de visitas", COMBO: "Combinado ludoteca y cafetería", CUSTOM: "Personalizada" };
export const WEEKDAY_LABEL = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

export type PlanInput = {
  name: unknown; kind: unknown; price: unknown; durationDays: unknown; visitsIncluded: unknown; hoursIncluded: unknown; minutesPerVisit: unknown; productCredit: unknown;
  discountPercent: unknown; maxChildren: unknown; shareable?: unknown; weekdays: unknown; benefits: unknown; restrictions: unknown; renewable?: unknown;
};
export type PlanData = {
  name: string; kind: PlanKind; priceCents: number; durationDays: number | null; visitsIncluded: number | null; minutesIncluded: number | null; minutesPerVisit: number | null; productCreditCents: number | null;
  discountPercent: number; maxChildren: number; shareable: boolean; weekdays: string | null; benefits: string | null; restrictions: string | null; renewable: boolean;
};

const optInt = (v: unknown, min: number, max: number, label: string): { ok: true; n: number | null } | { ok: false; error: string } => {
  const t = String(v ?? "").trim();
  if (t === "") return { ok: true, n: null };
  const n = Number(t);
  return Number.isInteger(n) && n >= min && n <= max ? { ok: true, n } : { ok: false, error: `${label}: un número entero de ${min} a ${max} (o vacío = sin límite)` };
};
/** «12.50» → 1250 (máx. 2 decimales). */
const solesToCents = (v: unknown): number | null => { const t = String(v ?? "").trim().replace(",", "."); if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null; const [i, d = ""] = t.split("."); return Number(i) * 100 + Number(d.padEnd(2, "0")); };

export function validatePlan(i: PlanInput): { ok: true; data: PlanData } | { ok: false; error: string } {
  const name = String(i.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 60) return { ok: false, error: "El nombre del plan debe tener de 1 a 60 caracteres" };
  const kind = String(i.kind ?? "CUSTOM") as PlanKind;
  if (!(PLAN_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "Tipo de plan no válido" };
  const price = solesToCents(i.price);
  if (price === null) return { ok: false, error: "Precio inválido (máx. 2 decimales)" };
  const duration = optInt(i.durationDays, 1, 3650, "Duración en días"); if (!duration.ok) return duration;
  const visits = optInt(i.visitsIncluded, 1, 100000, "Visitas incluidas"); if (!visits.ok) return visits;
  const hoursRaw = String(i.hoursIncluded ?? "").trim();
  let minutes: number | null = null;
  if (hoursRaw !== "") { const h = Number(hoursRaw.replace(",", ".")); if (!Number.isFinite(h) || h <= 0 || h > 100000 || Math.round(h * 60) !== h * 60 && Math.abs(h * 60 - Math.round(h * 60)) > 1e-6) return { ok: false, error: "Horas incluidas: un número mayor que 0 (puede tener decimales, p. ej. 1.5)" }; minutes = Math.round(h * 60); }
  const perVisit = optInt(i.minutesPerVisit, 1, 1440, "Minutos por visita"); if (!perVisit.ok) return perVisit;
  const creditRaw = String(i.productCredit ?? "").trim();
  let credit: number | null = null;
  if (creditRaw !== "") { credit = solesToCents(creditRaw); if (credit === null || credit <= 0) return { ok: false, error: "Crédito para productos inválido (máx. 2 decimales, mayor que 0)" }; }
  const disc = Number(String(i.discountPercent ?? "0").trim() || 0);
  if (!Number.isInteger(disc) || disc < 0 || disc > 100) return { ok: false, error: "El descuento debe ser un porcentaje de 0 a 100" };
  const maxChildren = Number(String(i.maxChildren ?? "1").trim() || 1);
  if (!Number.isInteger(maxChildren) || maxChildren < 1 || maxChildren > 20) return { ok: false, error: "Niños incluidos: de 1 a 20" };
  const wd = parseWeekdays(i.weekdays); if (!wd.ok) return wd;
  const benefits = String(i.benefits ?? "").trim().replace(/\s+/g, " ").slice(0, 500) || null;
  const restrictions = String(i.restrictions ?? "").trim().replace(/\s+/g, " ").slice(0, 500) || null;
  // Un plan sin nada que dar (ni visitas, horas, crédito, descuento ni pase por periodo) no tiene sentido
  if (visits.n === null && minutes === null && credit === null && disc === 0 && duration.n === null) return { ok: false, error: "El plan no da nada: indica visitas, horas, crédito, descuento o una duración (pase por periodo)" };
  return { ok: true, data: { name, kind, priceCents: price, durationDays: duration.n, visitsIncluded: visits.n, minutesIncluded: minutes, minutesPerVisit: perVisit.n, productCreditCents: credit, discountPercent: disc, maxChildren, shareable: i.shareable === true || i.shareable === "on", weekdays: wd.value, benefits, restrictions, renewable: !(i.renewable === false || i.renewable === "off") } };
}

/** «1,2,3» / lista de claves → «1,2,3» ordenado sin repetir (0 = domingo). Vacío = todos los días. */
export function parseWeekdays(v: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  const parts = Array.isArray(v) ? v.map(String) : String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length === 7) return { ok: true, value: null };
  const nums = [...new Set(parts.map(Number))];
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) return { ok: false, error: "Días de la semana no válidos" };
  return { ok: true, value: nums.sort((a, b) => a - b).join(",") };
}
export const weekdaysLabel = (w: string | null) => (w ? w.split(",").map((d) => WEEKDAY_LABEL[Number(d)]!.slice(0, 3)).join(", ") : "Todos los días");

const toNum = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return Math.floor(Date.UTC(y!, m! - 1, dd!) / 86_400_000); };
const fromNum = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => fromNum(toNum(d) + n);
export const daysBetween = (from: string, to: string) => toNum(to) - toNum(from);
/** Último día de vigencia: desde el inicio, `durationDays` días contando el primero (30 días desde el 1/1 vencen el 30/1). */
export const endDate = (startsOn: string, durationDays: number | null) => (durationDays === null ? null : addDays(startsOn, durationDays - 1));
export const weekdayOf = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
export const weekdayAllowed = (weekdays: string | null, d: string) => !weekdays || weekdays.split(",").includes(String(weekdayOf(d)));

export type MembershipLike = {
  status: string; startsOn: string; endsOn: string | null; visitsLeft: number | null; minutesLeft: number | null; creditLeftCents: number | null; weekdays: string | null;
};
export type MembershipState = "PENDING" | "NOT_STARTED" | "ACTIVE" | "EXPIRING" | "EXPIRED" | "USED_UP" | "CANCELLED";
export const STATE_LABEL: Record<MembershipState, string> = { PENDING: "Pago pendiente", NOT_STARTED: "Aún no inicia", ACTIVE: "Activa", EXPIRING: "Por vencer", EXPIRED: "Vencida", USED_UP: "Agotada", CANCELLED: "Cancelada" };
export const EXPIRING_DAYS = 7;
/** Se agotó cuando el plan tenía visitas o minutos y alguno de esos saldos llegó a 0. */
export const usedUp = (m: Pick<MembershipLike, "visitsLeft" | "minutesLeft">) => (m.visitsLeft !== null && m.visitsLeft <= 0) || (m.minutesLeft !== null && m.minutesLeft <= 0);
export function membershipState(m: MembershipLike, today: string): MembershipState {
  if (m.status === "CANCELLED") return "CANCELLED";
  if (m.status === "PENDING") return "PENDING";
  if (m.endsOn !== null && m.endsOn < today) return "EXPIRED";
  if (usedUp(m)) return "USED_UP";
  if (m.startsOn > today) return "NOT_STARTED";
  if (m.endsOn !== null && daysBetween(today, m.endsOn) <= EXPIRING_DAYS) return "EXPIRING";
  return "ACTIVE";
}
/** ¿Se puede usar hoy? (activa o por vencer, dentro de las fechas y el día de la semana permitido) */
export const usableToday = (m: MembershipLike, today: string) => { const s = membershipState(m, today); return (s === "ACTIVE" || s === "EXPIRING") && weekdayAllowed(m.weekdays, today); };

// ---------- Cobertura de una visita ----------
export type CoverageInput = {
  contractedMinutes: number; basePriceCents: number;
  visitsLeft: number | null; minutesLeft: number | null; minutesPerVisit: number | null;
};
export type Coverage = { coveredMinutes: number; baseCoveredCents: number; visitsUsed: number; minutesUsed: number };
/**
 * Cuánto del bloque contratado cubre la membresía. Cubre hasta `minutesPerVisit` (o todo el bloque) y, si hay bolsa de minutos, hasta lo que quede en ella.
 * Consume 1 visita solo si el plan tiene visitas incluidas y la cobertura es mayor que 0; consume minutos solo si hay bolsa.
 */
export function planCoverage(i: CoverageInput): Coverage {
  const none: Coverage = { coveredMinutes: 0, baseCoveredCents: 0, visitsUsed: 0, minutesUsed: 0 };
  if (i.contractedMinutes <= 0) return none;
  if (i.visitsLeft !== null && i.visitsLeft <= 0) return none;
  if (i.minutesLeft !== null && i.minutesLeft <= 0) return none;
  let covered = Math.min(i.contractedMinutes, i.minutesPerVisit ?? i.contractedMinutes);
  if (i.minutesLeft !== null) covered = Math.min(covered, i.minutesLeft);
  if (covered <= 0) return none;
  return { coveredMinutes: covered, baseCoveredCents: Math.round((i.basePriceCents * covered) / i.contractedMinutes), visitsUsed: i.visitsLeft !== null ? 1 : 0, minutesUsed: i.minutesLeft !== null ? covered : 0 };
}

export type DiscountInput = { discountPercent: number; creditLeftCents: number | null; timeDueCents: number; productsCents: number };
export type Discount = { discountCents: number; creditUsedCents: number };
/**
 * Descuento en porcentaje sobre lo que aún se debe de tiempo y productos, y después el crédito para productos (solo contra los productos, sin pasar de su saldo).
 * Nunca deja un total negativo.
 */
export function planDiscount(i: DiscountInput): Discount {
  const timeDue = Math.max(0, i.timeDueCents), products = Math.max(0, i.productsCents);
  const discountCents = i.discountPercent > 0 ? Math.round(((timeDue + products) * i.discountPercent) / 100) : 0;
  const productsAfter = Math.max(0, products - (products > 0 ? Math.round((products * i.discountPercent) / 100) : 0));
  const creditUsedCents = i.creditLeftCents !== null ? Math.max(0, Math.min(i.creditLeftCents, productsAfter)) : 0;
  return { discountCents, creditUsedCents };
}

/** Descuento por frecuencia: la mejor regla cuyas visitas se cumplen en su ventana. */
export type FrequencyRuleLike = { id: string; name: string; visitsRequired: number; windowDays: number; discountPercent: number };
export function bestFrequencyRule(rules: FrequencyRuleLike[], visitsInWindow: (windowDays: number) => number): FrequencyRuleLike | null {
  let best: FrequencyRuleLike | null = null;
  for (const r of rules) if (visitsInWindow(r.windowDays) >= r.visitsRequired && (!best || r.discountPercent > best.discountPercent)) best = r;
  return best;
}

/** Prioridad entre membresías utilizables de un niño: la que vence antes, luego la de menor saldo, luego la más antigua. */
export function pickMembership<T extends MembershipLike & { id: string; createdAt: Date }>(list: T[]): T | null {
  return [...list].sort((a, b) => (a.endsOn ?? "9999-12-31").localeCompare(b.endsOn ?? "9999-12-31") || (a.visitsLeft ?? 1e9) - (b.visitsLeft ?? 1e9) || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))[0] ?? null;
}

// ---------- Recompensas ----------
export const REWARD_KINDS = ["MINUTES", "COUPON_PERCENT", "COUPON_FIXED"] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];
export const REWARD_KIND_LABEL: Record<RewardKind, string> = { MINUTES: "Minutos de ludoteca para un menor", COUPON_PERCENT: "Cupón de descuento (%)", COUPON_FIXED: "Cupón de descuento (S/)" };
export function validateReward(i: { name: unknown; description: unknown; pointsCost: unknown; kind: unknown; value: unknown; validDays: unknown }): { ok: true; name: string; description: string | null; pointsCost: number; kind: RewardKind; value: number; validDays: number } | { ok: false; error: string } {
  const name = String(i.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 60) return { ok: false, error: "El nombre debe tener de 1 a 60 caracteres" };
  const kind = String(i.kind) as RewardKind;
  if (!(REWARD_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "Tipo de recompensa no válido" };
  const pointsCost = Number(i.pointsCost);
  if (!Number.isInteger(pointsCost) || pointsCost < 1 || pointsCost > 1_000_000) return { ok: false, error: "El costo en puntos debe ser un entero de 1 a 1 000 000" };
  let value: number;
  if (kind === "COUPON_FIXED") { const c = solesToCents(i.value); if (c === null || c <= 0) return { ok: false, error: "El valor del cupón (S/) es inválido" }; value = c; }
  else { value = Number(i.value); const max = kind === "MINUTES" ? 1440 : 100; if (!Number.isInteger(value) || value < 1 || value > max) return { ok: false, error: kind === "MINUTES" ? "Minutos: de 1 a 1440" : "El porcentaje debe ser de 1 a 100" }; }
  const validDays = Number(String(i.validDays ?? "30").trim() || 30);
  if (!Number.isInteger(validDays) || validDays < 1 || validDays > 365) return { ok: false, error: "Vigencia del cupón: de 1 a 365 días" };
  return { ok: true, name, description: String(i.description ?? "").trim().slice(0, 200) || null, pointsCost, kind, value, validDays };
}

export function validateRule(i: { name: unknown; visitsRequired: unknown; windowDays: unknown; discountPercent: unknown }): { ok: true; name: string; visitsRequired: number; windowDays: number; discountPercent: number } | { ok: false; error: string } {
  const name = String(i.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 60) return { ok: false, error: "El nombre debe tener de 1 a 60 caracteres" };
  const v = Number(i.visitsRequired), w = Number(i.windowDays), d = Number(i.discountPercent);
  if (!Number.isInteger(v) || v < 1 || v > 1000) return { ok: false, error: "Visitas requeridas: de 1 a 1000" };
  if (!Number.isInteger(w) || w < 1 || w > 365) return { ok: false, error: "Ventana en días: de 1 a 365" };
  if (!Number.isInteger(d) || d < 1 || d > 100) return { ok: false, error: "Descuento: de 1 a 100 %" };
  return { ok: true, name, visitsRequired: v, windowDays: w, discountPercent: d };
}
