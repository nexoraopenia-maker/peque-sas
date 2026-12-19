// Importación masiva de la carta (Excel/CSV o foto con IA): lógica PURA, compartida por el navegador (vista previa) y el servidor
// (que vuelve a validar todo antes de guardar). Sin BD, sin red, sin dependencias.
import { fold } from "@/lib/search/pure";

export const MAX_ROWS = 500;
export const MAX_NAME = 80;
export const MAX_CATEGORY = 60;            // mismo límite que createCategory
export const MAX_DESCRIPTION = 300;
export const MAX_PRICE_CENTS = 999_999;    // S/ 9,999.99: por encima casi siempre es un error de lectura («12.500» por «12.50»)
export const REPLACE_WORD = "REEMPLAZAR";
/** Foto ya reducida en el navegador (las Server Actions aceptan hasta 1 MB por petición). */
export const MAX_PHOTO_BYTES = 950 * 1024;
/** Lado mayor de la foto que se envía a la IA (más no mejora la lectura y cuesta más). */
export const PHOTO_MAX_SIDE = 1568;

export const FIELDS = ["name", "category", "price", "description", "available"] as const;
export type Field = (typeof FIELDS)[number];
export const FIELD_LABEL: Record<Field, string> = { name: "Nombre", category: "Categoría", price: "Precio", description: "Descripción", available: "Disponible" };
/** Columna elegida para cada campo (-1 = ninguna). */
export type Mapping = Record<Field, number>;

/** Fila editable de la vista previa. El precio queda como texto para que se pueda corregir tal como se escribió. */
export type DraftRow = { key: string; name: string; category: string; price: string; description: string; available: boolean; note?: string };
export type RowCheck = { errors: string[]; warnings: string[]; status: "new" | "update" | "blocked" };
/** Lo que ya existe en el establecimiento, por nombre plegado: `carta` = producto terminado y vendible (se puede actualizar); `other` = insumo u otro tipo (no se toca). */
export type ExistingIndex = Map<string, "carta" | "other">;

/** Clave para comparar nombres: sin tildes, minúsculas y espacios simples («Lomo  Saltado» = «lomo saltado»). */
export const nameKey = (s: string) => fold(s).replace(/\s+/g, " ").trim();
/** Texto limpio de una celda: sin caracteres de control y con espacios simples. */
export const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// ---------- Precio ----------
export type PriceResult = { ok: true; cents: number } | { ok: false; error: string };
/**
 * «S/ 12.50», «S/.12,5», «12.5 soles», «1,200.00» o un número de Excel → céntimos. Rechaza 0, negativos, más de 2 decimales, texto y
 * precios por encima de S/ 9,999.99 (suelen ser errores de lectura).
 */
export function parsePrice(raw: unknown): PriceResult {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return { ok: false, error: "Precio inválido" };
    const cents = Math.round(raw * 100);
    if (Math.abs(raw * 100 - cents) > 1e-6) return { ok: false, error: "El precio tiene más de 2 decimales" };
    return range(cents);
  }
  let t = String(raw ?? "").replace(/[\s ]+/g, "").toLowerCase();
  if (!t) return { ok: false, error: "Falta el precio" };
  t = t.replace(/^(s\/\.?|pen|soles?)/, "").replace(/(s\/\.?|pen|soles?)$/, "");
  if (t.startsWith("-")) return { ok: false, error: "El precio no puede ser negativo" };
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t)) t = t.replace(/,/g, "");                          // 1,200.50
  else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");     // 1.200,50
  else t = t.replace(",", ".");
  if (/^\d+\.\d{3,}$/.test(t)) return { ok: false, error: "El precio tiene más de 2 decimales" };
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return { ok: false, error: `Precio inválido: «${clean(raw, 20)}»` };
  const [i, d = ""] = t.split(".");
  return range(Number(i) * 100 + Number(d.padEnd(2, "0")));
}
function range(cents: number): PriceResult {
  if (cents <= 0) return { ok: false, error: cents === 0 ? "El precio debe ser mayor que 0" : "El precio no puede ser negativo" };
  if (cents > MAX_PRICE_CENTS) return { ok: false, error: "Precio demasiado alto (máx. S/ 9,999.99): revísalo" };
  return { ok: true, cents };
}
export const centsToText = (cents: number) => (cents / 100).toFixed(2);

// ---------- Disponible ----------
const YES = new Set(["si", "s", "yes", "y", "1", "true", "x", "verdadero", "disponible", "activo", "ok", "hay"]);
const NO = new Set(["no", "n", "0", "false", "falso", "agotado", "inactivo", "nodisponible", "sinstock", "nohay"]);
/** Celda vacía = disponible. Devuelve null si no se entiende (la fila queda disponible con un aviso). */
export function parseAvailable(raw: unknown): boolean | null {
  if (typeof raw === "boolean") return raw;
  const t = fold(String(raw ?? "")).replace(/[\s.!¡]/g, "");
  if (!t) return true;
  if (YES.has(t)) return true;
  if (NO.has(t)) return false;
  return null;
}

// ---------- Columnas ----------
const SYNONYMS: Record<Field, string[]> = {
  name: ["nombre", "producto", "plato", "platillo", "item", "articulo", "nombre del producto", "nombre del plato", "name", "product", "bebida", "carta"],
  category: ["categoria", "seccion", "tipo", "grupo", "familia", "rubro", "linea", "category", "section"],
  price: ["precio", "precio de venta", "precio venta", "pvp", "p venta", "precio unitario", "valor", "importe", "monto", "price", "precio s", "soles", "costo"],
  description: ["descripcion", "detalle", "ingredientes", "contenido", "description", "notas", "observaciones"],
  available: ["disponible", "disponibilidad", "activo", "estado", "available", "en carta", "visible"],
};
const headerKey = (h: string) => fold(h).replace(/[^a-z0-9]+/g, " ").trim();

/** Adivina qué columna es cada campo por los títulos (y, si no hay títulos reconocibles, por el contenido). */
export function guessMapping(table: string[][]): { mapping: Mapping; hasHeader: boolean } {
  const header = (table[0] ?? []).map(headerKey);
  const mapping: Mapping = { name: -1, category: -1, price: -1, description: -1, available: -1 };
  const used = new Set<number>();
  for (const pass of [3, 2, 1] as const) {
    for (const f of FIELDS) {
      if (mapping[f] >= 0) continue;
      const idx = header.findIndex((h, i) => !used.has(i) && !!h && SYNONYMS[f].some((s) => (pass === 3 ? h === s : pass === 2 ? h.startsWith(`${s} `) || h.endsWith(` ${s}`) : h.includes(s))));
      if (idx >= 0) { mapping[f] = idx; used.add(idx); }
    }
  }
  const hasHeader = mapping.name >= 0 || mapping.price >= 0;
  if (hasHeader) return { mapping, hasHeader };
  // Sin títulos: la columna con más precios válidos es el precio; la primera columna de texto, el nombre.
  const body = table.slice(0, 60), cols = Math.max(0, ...body.map((r) => r.length));
  let best = -1, bestScore = 0;
  for (let c = 0; c < cols; c++) {
    const filled = body.filter((r) => (r[c] ?? "").trim() !== "");
    const score = filled.length ? filled.filter((r) => parsePrice(r[c]).ok).length / filled.length : 0;
    if (score > bestScore && score >= 0.6) { best = c; bestScore = score; }
  }
  const out: Mapping = { name: -1, category: -1, price: best, description: -1, available: -1 };
  for (let c = 0; c < cols; c++) if (c !== best && body.some((r) => /[a-záéíóúñ]/i.test(r[c] ?? ""))) { out.name = c; break; }
  return { mapping: out, hasHeader: false };
}

let seq = 0;
export const newKey = () => `r${Date.now().toString(36)}${(++seq).toString(36)}`;

/**
 * Tabla + columnas elegidas → filas editables. Filas vacías se omiten. Una fila que solo tiene texto en la columna del nombre (sin precio
 * ni nada más) se toma como TÍTULO DE SECCIÓN: su texto pasa a ser la categoría de las filas siguientes que no traen categoría propia.
 */
export function buildDrafts(table: string[][], mapping: Mapping, hasHeader: boolean): DraftRow[] {
  const cell = (r: string[], f: Field) => (mapping[f] >= 0 ? String(r[mapping[f]] ?? "") : "");
  const rows: DraftRow[] = [];
  let section = "";
  for (const r of table.slice(hasHeader ? 1 : 0)) {
    if (!r.some((c) => String(c ?? "").trim() !== "")) continue;
    const name = clean(cell(r, "name"), MAX_NAME + 20);
    const others = (["category", "price", "description", "available"] as const).some((f) => cell(r, f).trim() !== "");
    const extra = r.some((c, i) => !Object.values(mapping).includes(i) && String(c ?? "").trim() !== "");
    if (name && !others && !extra) { section = clean(name, MAX_CATEGORY); continue; }
    const av = parseAvailable(cell(r, "available"));
    const priceRaw = cell(r, "price").trim();
    const p = parsePrice(priceRaw);
    rows.push({
      key: newKey(), name, category: clean(cell(r, "category"), MAX_CATEGORY + 20) || section,
      price: p.ok ? centsToText(p.cents) : priceRaw, description: clean(cell(r, "description"), MAX_DESCRIPTION + 50), available: av ?? true,
      ...(av === null ? { note: `«${clean(cell(r, "available"), 15)}» en Disponible no se entiende: quedó como disponible` } : {}),
    });
  }
  return rows;
}

// ---------- Lo que devuelve la IA ----------
export type AiItem = { category: string | null; name: string; price: number | null; description: string | null };
export function draftsFromAi(items: AiItem[]): DraftRow[] {
  return items.slice(0, MAX_ROWS).map((i) => {
    const p = i.price === null ? null : parsePrice(i.price);
    return { key: newKey(), name: clean(i.name, MAX_NAME + 20), category: clean(i.category, MAX_CATEGORY + 20), price: p && p.ok ? centsToText(p.cents) : i.price === null ? "" : String(i.price), description: clean(i.description, MAX_DESCRIPTION + 50), available: true };
  });
}

// ---------- Validación ----------
/** Revisa cada fila: nombre, precio, largos, duplicados dentro de la lista y choque con productos que no son de la carta. */
export function checkRows(rows: DraftRow[], existing: ExistingIndex): RowCheck[] {
  const first = new Map<string, number>();
  return rows.map((r, idx) => {
    const errors: string[] = [], warnings: string[] = [];
    const name = clean(r.name, 1000), k = nameKey(name);
    if (!name) errors.push("Falta el nombre");
    else if (name.length > MAX_NAME) errors.push(`Nombre demasiado largo (máx. ${MAX_NAME})`);
    const p = parsePrice(r.price);
    if (!p.ok) errors.push(p.error);
    if (clean(r.category, 1000).length > MAX_CATEGORY) errors.push(`Categoría demasiado larga (máx. ${MAX_CATEGORY})`);
    if (clean(r.description, 1000).length > MAX_DESCRIPTION) errors.push(`Descripción demasiado larga (máx. ${MAX_DESCRIPTION})`);
    if (!clean(r.category, 10)) warnings.push("Sin categoría");
    if (r.note) warnings.push(r.note);
    if (k) {
      const prev = first.get(k);
      if (prev !== undefined) errors.push(`Duplicado: «${name}» ya está en la fila ${prev + 1}`);
      else first.set(k, idx);
    }
    const ex = k ? existing.get(k) : undefined;
    if (ex === "other") errors.push("Ya existe un insumo o producto que no es de la carta con este nombre: cámbialo");
    return { errors, warnings, status: ex === "other" || errors.length ? "blocked" : ex === "carta" ? "update" : "new" };
  });
}

export type CleanRow = { name: string; key: string; category: string | null; priceCents: number; description: string | null; available: boolean };
/** Filas listas para guardar (solo si NINGUNA tiene errores). */
export function finalize(rows: DraftRow[], existing: ExistingIndex): { ok: true; rows: CleanRow[] } | { ok: false; error: string } {
  if (rows.length === 0) return { ok: false, error: "No hay filas para importar" };
  if (rows.length > MAX_ROWS) return { ok: false, error: `Máximo ${MAX_ROWS} productos por importación` };
  const checks = checkRows(rows, existing);
  const bad = checks.findIndex((c) => c.errors.length > 0);
  if (bad >= 0) return { ok: false, error: `Fila ${bad + 1}: ${checks[bad]!.errors[0]}` };
  return {
    ok: true,
    rows: rows.map((r) => {
      const name = clean(r.name, MAX_NAME), p = parsePrice(r.price);
      return { name, key: nameKey(name), category: clean(r.category, MAX_CATEGORY) || null, priceCents: p.ok ? p.cents : 0, description: clean(r.description, MAX_DESCRIPTION) || null, available: r.available === true };
    }),
  };
}

/** Productos de la carta actual que «Reemplazar carta completa» retiraría (los que no vienen en la lista). */
export const retiredBy = (cartaKeys: string[], rows: { name: string }[]) => { const keep = new Set(rows.map((r) => nameKey(r.name))); return cartaKeys.filter((k) => !keep.has(k)); };
