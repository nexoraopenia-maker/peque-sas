/**
 * V2-8 — Diferencias para la auditoría (lógica pura). Compara el estado ANTERIOR y el NUEVO de un registro y devuelve un cambio por campo.
 * Reglas de privacidad: los campos secretos (contraseñas, tokens, hashes, llaves) y los datos sensibles de menores (alergias, salud, seguro)
 * NUNCA se guardan: se registra que cambiaron, con el valor enmascarado. Ningún valor supera 500 caracteres (límite de la tabla).
 */
export type FieldChange = { field: string; before: string | null; after: string | null };

export const SECRET_KEY = /pass(word)?|secret|token|hash|api[-_]?key|authorization|credential|cvv|private/i;
export const SENSITIVE_KEY = /allerg|medical|diagnos|medicat|pediatr|insurance|blood|dietary|disab/i;
export const IGNORED_KEYS = new Set(["id", "tenantId", "createdAt", "updatedAt", "createdById", "sessionVersion"]);
export const MASK_SECRET = "••••••", MASK_SENSITIVE = "(dato sensible)";
export const MAX_VALUE = 500, MAX_FIELDS = 40;

function text(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v === "object") { try { return JSON.stringify(v, Object.keys(v as object).sort()); } catch { return "[objeto]"; } }
  return String(v);
}
const cut = (s: string | null) => (s !== null && s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE - 1)}…` : s);

/** Cambios entre `before` y `after`. Un registro nuevo (before null) lista los campos con valor; uno eliminado (after null), los que tenía. */
export function diffFields(before: Record<string, unknown> | null, after: Record<string, unknown> | null): FieldChange[] {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter((k) => !IGNORED_KEYS.has(k)).sort();
  const out: FieldChange[] = [];
  for (const k of keys) {
    const b = text(before?.[k]), a = text(after?.[k]);
    if (b === a) continue;
    const hide = SECRET_KEY.test(k) ? MASK_SECRET : SENSITIVE_KEY.test(k) ? MASK_SENSITIVE : null;
    out.push({ field: k.slice(0, 80), before: hide && b !== null ? hide : cut(b), after: hide && a !== null ? hide : cut(a) });
    if (out.length >= MAX_FIELDS) break;
  }
  return out;
}

/** Texto corto de un cambio para listados. */
export const describeChange = (c: FieldChange) => `${c.field}: ${c.before ?? "—"} → ${c.after ?? "—"}`;
