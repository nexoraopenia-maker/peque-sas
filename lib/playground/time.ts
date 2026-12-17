// Lógica pura: todo se calcula con timestamps persistidos (checkInAt/checkOutAt), nunca con un cronómetro del navegador.
export type Light = "green" | "yellow" | "red";

const MIN = 60_000;
export const WARNING_MINUTES = 5;

export type SessionTimes = { checkInAt: Date; contractedMinutes: number };

export function elapsedMs(s: SessionTimes, now: Date): number {
  return Math.max(0, now.getTime() - s.checkInAt.getTime());
}

export function remainingMs(s: SessionTimes, now: Date): number {
  return s.contractedMinutes * MIN - elapsedMs(s, now);
}

/** Verde: tiempo disponible; amarillo: quedan ≤ `warningMinutes` (5 por defecto); rojo: tiempo agotado o excedido. */
export function light(s: SessionTimes, now: Date, warningMinutes: number = WARNING_MINUTES): Light {
  const r = remainingMs(s, now);
  if (r <= 0) return "red";
  return r <= warningMinutes * MIN ? "yellow" : "green";
}

/**
 * Minutos que se COBRAN como excedente: cada minuto iniciado pasado el tiempo contratado, menos el margen de gracia (`graceMinutes`, 0 por defecto).
 * Es continuo, sin saltos: con 5 min de gracia, 4 min pasados no cuestan nada, 5 min pasados tampoco y 6 min pasados cobran 1.
 */
export function extraMinutes(s: SessionTimes, now: Date, graceMinutes = 0): number {
  const over = -remainingMs(s, now);
  return over <= 0 ? 0 : Math.max(0, Math.ceil(over / MIN) - Math.max(0, graceMinutes));
}

export function amountCents(s: SessionTimes & { basePriceCents: number; extraMinuteCents: number }, now: Date, graceMinutes = 0): number {
  return s.basePriceCents + extraMinutes(s, now, graceMinutes) * s.extraMinuteCents;
}

/**
 * Estado operativo de una sesión abierta para recepción (lógica pura, la misma en servidor y en pantalla):
 *  ACTIVE   · queda más tiempo que la ventana de aviso.
 *  DUE_SOON · quedan ≤ `warningMinutes` (por vencer).
 *  TIME_UP  · el tiempo contratado se agotó pero aún no se cobra nada (margen de gracia).
 *  EXCEEDED · ya corren minutos de excedente que se suman al cobro final.
 * «Cerrado / cobrado» no es un estado de una sesión abierta: es el estado de la sesión ya cobrada (ver `closedLabel`).
 */
export type SessionState = "ACTIVE" | "DUE_SOON" | "TIME_UP" | "EXCEEDED";
export type TimeRules = { warningMinutes: number; graceMinutes: number };
export const DEFAULT_TIME_RULES: TimeRules = { warningMinutes: WARNING_MINUTES, graceMinutes: 0 };
export const STATE_LABEL: Record<SessionState, string> = { ACTIVE: "Activo", DUE_SOON: "Por vencer", TIME_UP: "Tiempo agotado", EXCEEDED: "Excedido" };
export const CLOSED_LABEL = "Cerrado / cobrado";

export function sessionState(s: SessionTimes, now: Date, rules: TimeRules = DEFAULT_TIME_RULES): SessionState {
  const r = remainingMs(s, now);
  if (r > rules.warningMinutes * MIN) return "ACTIVE";
  if (r > 0) return "DUE_SOON";
  return extraMinutes(s, now, rules.graceMinutes) > 0 ? "EXCEEDED" : "TIME_UP";
}

/** Instantes (ms epoch) en que la sesión cambia de estado: lo único que necesita la pantalla para mostrar el estado sin consultar al servidor cada segundo. */
export function stateTimeline(s: SessionTimes, rules: TimeRules = DEFAULT_TIME_RULES) {
  const dueAt = s.checkInAt.getTime() + s.contractedMinutes * MIN;
  return { warnAt: dueAt - rules.warningMinutes * MIN, dueAt, billedFrom: dueAt + rules.graceMinutes * MIN };
}

/** Estado en el instante `nowMs` según la línea de tiempo de la sesión (la usa la pantalla; equivale a `sessionState`). */
export function stateAt(t: { warnAt: number; dueAt: number; billedFrom: number }, nowMs: number): SessionState {
  if (nowMs < t.warnAt) return "ACTIVE";
  if (nowMs < t.dueAt) return "DUE_SOON";
  return nowMs > t.billedFrom ? "EXCEEDED" : "TIME_UP";
}

/** Valida la configuración de tiempos: enteros, aviso de 1 a 60 min y gracia de 0 a 60 min. */
export function parseTimeRules(i: { warningMinutes: unknown; graceMinutes: unknown }): { ok: true; rules: TimeRules } | { ok: false; error: string } {
  const w = Number(i.warningMinutes), g = Number(i.graceMinutes);
  if (!Number.isInteger(w) || w < 1 || w > 60) return { ok: false, error: "El aviso previo debe ser de 1 a 60 minutos" };
  if (!Number.isInteger(g) || g < 0 || g > 60) return { ok: false, error: "El margen de gracia debe ser de 0 a 60 minutos" };
  return { ok: true, rules: { warningMinutes: w, graceMinutes: g } };
}

/** Cuenta regresiva «mm:ss» (con horas si pasa de 59 min): la que se muestra en el panel de recepción. */
export function formatClock(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const total = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${sign}${h}:${p(m)}:${p(sec)}` : `${sign}${p(m)}:${p(sec)}`;
}

export function formatDuration(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const total = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60);
  return `${sign}${h > 0 ? `${h}h ` : ""}${m}m`;
}
