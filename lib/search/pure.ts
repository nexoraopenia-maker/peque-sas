// Búsqueda de familias: lógica pura (sin BD). La consulta real está en lib/search/children.ts.
export const MIN_QUERY = 2;
export const MAX_TOKENS = 4;
const ACCENTS_FROM = "áéíóúüñÁÉÍÓÚÜÑ";
const ACCENTS_TO = "aeiouunAEIOUUN";

/** Minúsculas y sin tildes (también ñ→n y ü→u). Mismo plegado que usa la consulta SQL, para que «sebastian» encuentre «Sebastián». */
export function fold(s: string): string {
  let out = "";
  for (const ch of s) { const i = ACCENTS_FROM.indexOf(ch); out += i >= 0 ? ACCENTS_TO[i] : ch; }
  return out.toLowerCase();
}

/** Palabras de la búsqueda: plegadas, sin vacíos, ≤ 40 caracteres cada una y como mucho MAX_TOKENS (todas deben coincidir). */
export function searchTokens(q: string): string[] {
  return fold(q).replace(/[\u0000-\u001f\u007f]/g, " ").split(/\s+/).map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, MAX_TOKENS);
}

/** ¿La búsqueda tiene suficiente información para consultar? (evita listar todo con una sola letra) */
export const isSearchable = (q: string) => searchTokens(q).join("").length >= MIN_QUERY;

/** Escapa los comodines de LIKE (% _ \) para que el texto del usuario se busque literalmente. */
export const likeEscape = (t: string) => t.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Expresión SQL equivalente a `fold(col)`: sustituye vocales con tilde, ñ y ü (mayúsculas y minúsculas) y pasa a minúsculas ASCII. */
export function foldSql(col: string): string {
  let expr = col;
  for (let i = 0; i < ACCENTS_FROM.length; i++) expr = `replace(${expr}, '${ACCENTS_FROM[i]}', '${ACCENTS_TO[i]}')`;
  return `lower(${expr})`;
}

/** Siguiente pulsera libre: el menor entero ≥ 1 que no esté en uso entre las sesiones abiertas (los códigos no numéricos no cuentan). */
export function nextBracelet(openCodes: string[]): string {
  const used = new Set(openCodes.map((c) => c.trim()).filter((c) => /^\d{1,6}$/.test(c)).map(Number));
  let n = 1;
  while (used.has(n)) n++;
  return String(n);
}

/** Tarifa sugerida: la última que usó ese menor si sigue activa; si no, la más corta. */
export function pickDefaultRate(rates: { id: string; minutes: number }[], lastRateId?: string | null): string | null {
  if (lastRateId && rates.some((r) => r.id === lastRateId)) return lastRateId;
  return [...rates].sort((a, b) => a.minutes - b.minutes)[0]?.id ?? null;
}
