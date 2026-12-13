/** Incidencias (lógica PURA): etiquetas, gravedad y reglas de edición compartidas por ludoteca y guardería. */
export type IncidentKind = "PLAYGROUND" | "DAYCARE";
export type IncidentType = "FALL" | "ALLERGY" | "BEHAVIOR" | "HEALTH" | "OTHER";
export type Severity = "LOW" | "MEDIUM" | "HIGH";

export const INCIDENT_TYPE_LABEL: Record<IncidentType, string> = { FALL: "Caída", ALLERGY: "Alergia", BEHAVIOR: "Conducta", HEALTH: "Salud", OTHER: "Otro" };
export const SEVERITY_LABEL: Record<Severity, string> = { LOW: "Leve", MEDIUM: "Media", HIGH: "Grave" };
export const SEVERITIES = ["LOW", "MEDIUM", "HIGH"] as const;
const RANK: Record<Severity, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

export const isSeverity = (v: unknown): v is Severity => v === "LOW" || v === "MEDIUM" || v === "HIGH";
export const isIncidentKind = (v: unknown): v is IncidentKind => v === "PLAYGROUND" || v === "DAYCARE";
export const severityAtLeast = (s: Severity, min: Severity) => RANK[s] >= RANK[min];
/** Sin detalle guardado (incidencias anteriores a la migración 0022) la gravedad es «Leve». */
export const severityOf = (v: unknown): Severity => (isSeverity(v) ? v : "LOW");

export const MIN_DESCRIPTION = 3, MAX_DESCRIPTION = 1000;
/** Descripción válida tras recortar espacios; devuelve el texto limpio o el error en español. */
export function cleanDescription(v: unknown): { ok: true; text: string } | { ok: false; error: string } {
  const t = String(v ?? "").trim();
  if (t.length < MIN_DESCRIPTION) return { ok: false, error: `Describe la incidencia (mínimo ${MIN_DESCRIPTION} caracteres)` };
  if (t.length > MAX_DESCRIPTION) return { ok: false, error: `La descripción admite hasta ${MAX_DESCRIPTION} caracteres` };
  return { ok: true, text: t };
}
