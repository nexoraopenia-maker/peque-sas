// Reglas del tiempo adicional (lógica pura, sin BD). Se calcula con minutos de diferencia entre timestamps persistidos, nunca con un reloj del navegador.
// Sin regla configurada rige lo de siempre: cada minuto iniciado pasado el margen de gracia, a la tarifa por minuto del plan (`PlaygroundRate.extraMinuteCents`).
export type OverageMode = "PER_MINUTE" | "PER_BLOCK";
export type Rounding = "UP" | "NEAREST" | "DOWN";
export type OverageRule = { mode: OverageMode; blockMinutes: number; blockPriceCents: number | null; rounding: Rounding };
export const DEFAULT_OVERAGE_RULE: OverageRule = { mode: "PER_MINUTE", blockMinutes: 15, blockPriceCents: null, rounding: "UP" };

export const MODE_LABEL: Record<OverageMode, string> = { PER_MINUTE: "Por minuto", PER_BLOCK: "Por bloque de minutos" };
export const ROUNDING_LABEL: Record<Rounding, string> = { UP: "Hacia arriba (todo minuto o bloque iniciado se cobra)", NEAREST: "Al más cercano (desde la mitad se cobra)", DOWN: "Hacia abajo (solo se cobra lo completo)" };

const MIN = 60_000;

/**
 * Unidades (minutos o bloques) que se COBRAN como excedente. El margen de gracia se descuenta primero y de forma continua (sin saltos); lo que
 * queda se redondea según la regla. Con la regla por defecto equivale al cálculo de siempre: `ceil(minutos pasados) − gracia`.
 */
export function overageUnits(overMs: number, graceMinutes: number, rule: OverageRule = DEFAULT_OVERAGE_RULE): number {
  const netMs = overMs - Math.max(0, graceMinutes) * MIN;
  if (netMs <= 0) return 0;
  const unitMs = (rule.mode === "PER_BLOCK" ? rule.blockMinutes : 1) * MIN;
  const q = netMs / unitMs;
  return rule.rounding === "UP" ? Math.ceil(q) : rule.rounding === "NEAREST" ? Math.round(q) : Math.floor(q);
}

export type OverageCharge = { units: number; minutes: number; unitCents: number; totalCents: number; description: string };

/** Precio de cada unidad: el del plan por minuto, o el del bloque (si no se fijó, el de los minutos del bloque a la tarifa por minuto). */
export function overageUnitCents(rule: OverageRule, extraMinuteCents: number): number {
  return rule.mode === "PER_BLOCK" ? (rule.blockPriceCents ?? extraMinuteCents * rule.blockMinutes) : extraMinuteCents;
}

export function overageCharge(units: number, rule: OverageRule, extraMinuteCents: number): OverageCharge {
  const unitCents = overageUnitCents(rule, extraMinuteCents);
  const minutes = units * (rule.mode === "PER_BLOCK" ? rule.blockMinutes : 1);
  return { units, minutes, unitCents, totalCents: units * unitCents, description: rule.mode === "PER_BLOCK" ? `Bloques de ${rule.blockMinutes} min excedidos` : "Minutos excedidos" };
}

const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;

/** Condiciones del tiempo adicional en lenguaje claro, para comunicarlas al cliente (ticket y pantalla). */
export function describeOverage(rule: OverageRule, extraMinuteCents: number, graceMinutes: number): string[] {
  const out: string[] = [];
  out.push(graceMinutes > 0 ? `Tolerancia: ${graceMinutes} min sin costo después del tiempo contratado.` : "Sin tolerancia: el tiempo adicional se cobra desde el primer minuto.");
  const unit = overageUnitCents(rule, extraMinuteCents);
  if (extraMinuteCents <= 0 && rule.mode === "PER_MINUTE") { out.push("Tiempo adicional sin costo."); return out; }
  const how = rule.rounding === "UP" ? "se cobra todo lo iniciado" : rule.rounding === "NEAREST" ? "se redondea al más cercano" : "solo se cobra lo completo";
  out.push(rule.mode === "PER_BLOCK" ? `Tiempo adicional: ${soles(unit)} por bloque de ${rule.blockMinutes} min (${how}).` : `Tiempo adicional: ${soles(unit)} por minuto (${how}).`);
  return out;
}

export function parseOverageRule(i: { mode: unknown; blockMinutes: unknown; blockPriceCents: unknown; rounding: unknown }): { ok: true; rule: OverageRule } | { ok: false; error: string } {
  const mode = String(i.mode ?? "") as OverageMode, rounding = String(i.rounding ?? "") as Rounding;
  if (mode !== "PER_MINUTE" && mode !== "PER_BLOCK") return { ok: false, error: "Elige cómo se cobra el tiempo adicional" };
  if (rounding !== "UP" && rounding !== "NEAREST" && rounding !== "DOWN") return { ok: false, error: "Elige la regla de redondeo" };
  const blockMinutes = Number(i.blockMinutes);
  if (!Number.isInteger(blockMinutes) || blockMinutes < 1 || blockMinutes > 240) return { ok: false, error: "El bloque debe ser de 1 a 240 minutos" };
  const raw = String(i.blockPriceCents ?? "").trim();
  let blockPriceCents: number | null = null;
  if (raw !== "") {
    const soles = Number(raw.replace(",", "."));
    blockPriceCents = Math.round(soles * 100);
    if (!Number.isFinite(soles) || soles < 0 || blockPriceCents > 10_000_000) return { ok: false, error: "El precio del bloque no es válido" };
  }
  return { ok: true, rule: { mode, blockMinutes, blockPriceCents: mode === "PER_BLOCK" ? blockPriceCents : null, rounding } };
}

/** Tiempo personalizado al ingresar: minutos libres con precio proporcional a la tarifa elegida (redondeado al céntimo). */
export const CUSTOM_MIN = 5, CUSTOM_MAX = 480;
export function customDuration(rate: { minutes: number; priceCents: number }, raw: unknown): { ok: true; minutes: number; priceCents: number } | { ok: false; error: string } {
  const text = String(raw ?? "").trim();
  if (text === "") return { ok: true, minutes: rate.minutes, priceCents: rate.priceCents };
  const minutes = Number(text);
  if (!Number.isInteger(minutes) || minutes < CUSTOM_MIN || minutes > CUSTOM_MAX) return { ok: false, error: `El tiempo personalizado debe ser de ${CUSTOM_MIN} a ${CUSTOM_MAX} minutos` };
  return { ok: true, minutes, priceCents: Math.round((rate.priceCents * minutes) / rate.minutes) };
}
