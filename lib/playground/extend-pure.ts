// «Extender tiempo»: lógica pura (sin BD). La ampliación suma minutos y precio de una tarifa a la sesión abierta; el cobro de salida se
// recalcula con las reglas de siempre (settleTime): base = precio acumulado, minutos excedidos = desde el nuevo tiempo contratado.
export const MAX_CONTRACTED_MINUTES = 720; // una sesión no puede contratar más de 12 h en total

export type SessionTerms = { contractedMinutes: number; basePriceCents: number };
export type Extension = { minutes: number; priceCents: number };

export function applyExtension(s: SessionTerms, e: Extension): SessionTerms {
  return { contractedMinutes: s.contractedMinutes + e.minutes, basePriceCents: s.basePriceCents + e.priceCents };
}

/** Mensaje de error si la ampliación no es válida; null si se puede aplicar. */
export function validateExtension(s: SessionTerms, e: Extension): string | null {
  if (!Number.isSafeInteger(e.minutes) || e.minutes <= 0) return "La tarifa de ampliación no es válida";
  if (!Number.isSafeInteger(e.priceCents) || e.priceCents < 0) return "La tarifa de ampliación no es válida";
  if (s.contractedMinutes + e.minutes > MAX_CONTRACTED_MINUTES) return `El tiempo contratado no puede superar ${MAX_CONTRACTED_MINUTES / 60} horas`;
  return null;
}

/** Texto de la línea base del comprobante: «Tarifa 60 min (incluye +30 min ampliados)». */
export function baseRateDescription(contractedMinutes: number, extendedMinutes: number): string {
  return extendedMinutes > 0 ? `Tarifa ${contractedMinutes} min (incluye +${extendedMinutes} min ampliados)` : `Tarifa ${contractedMinutes} min`;
}
