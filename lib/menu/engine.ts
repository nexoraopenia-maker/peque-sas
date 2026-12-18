/**
 * Motor del configurador (V2-6), adaptado del Food Experience de Nexara: qué se puede elegir y cuánto cuesta.
 *
 * UNA SOLA VERDAD: lo usan el navegador (para mostrar el precio mientras se arma el plato) y el servidor (para cobrarlo), con las mismas reglas. La diferencia es
 * de autoridad: el servidor vuelve a leer precios y reglas de la base y su resultado es el que vale; del navegador solo recibe ids y cantidades.
 * Importes en céntimos enteros; sin dependencias (ni Prisma ni React).
 */
export type Placement = "WHOLE" | "LEFT" | "RIGHT";
export type EngineOption = { id: string; name: string; priceCents: number; includedQuantity: number; maxQuantity: number; isRequired: boolean; isAvailable: boolean };
export type EngineGroup = { id: string; name: string; minSelect: number; maxSelect: number; allowHalves: boolean; options: EngineOption[] };
export type EngineConfig = { basePriceCents: number; groups: EngineGroup[]; conflicts: [string, string][]; halfFactor: number };
export type Selection = { id: string; quantity: number; placement?: Placement };
export type EngineRow = { optionId: string; groupName: string; optionName: string; priceCents: number; quantity: number; isRemoval: boolean; placement: "LEFT" | "RIGHT" | null };
export type EngineError = { code: "UNKNOWN" | "UNAVAILABLE" | "MIN" | "MAX" | "QUANTITY" | "REQUIRED" | "CONFLICT" | "HALF"; message: string; groupId?: string };
export type Evaluation = { rows: EngineRow[]; unitPriceCents: number; errors: EngineError[] };

/** Con lo que el plato llega marcado: lo que trae de serie. */
export function defaultSelection(config: EngineConfig): Selection[] {
  return config.groups.flatMap((g) => {
    const included = g.options.filter((o) => o.includedQuantity > 0 && o.isAvailable);
    return (g.maxSelect === 1 ? included.slice(0, 1) : included).map((o) => ({ id: o.id, quantity: o.includedQuantity }));
  });
}

/** Con lo que se abre el configurador: lo de serie y lo único posible (un obligatorio con una sola salida no es una pregunta). */
export function openingSelection(config: EngineConfig): Selection[] {
  const selection = defaultSelection(config);
  const chosen = new Set(selection.map((s) => s.id));
  for (const g of config.groups) {
    const available = g.options.filter((o) => o.isAvailable);
    if (g.minSelect > 0 && available.length === g.minSelect) for (const o of available) if (!chosen.has(o.id)) selection.push({ id: o.id, quantity: 1 });
  }
  return selection;
}

export type Blocked = { reason: "SOLD_OUT" } | { reason: "CONFLICT"; other: string } | { reason: "MAX"; max: number };
/** Por qué una opción no se puede marcar (null = se puede). */
export function blockedBy(config: EngineConfig, selections: readonly Selection[], optionId: string): Blocked | null {
  const chosen = new Set(selections.map((s) => s.id));
  if (chosen.has(optionId)) return null;
  const group = config.groups.find((g) => g.options.some((o) => o.id === optionId));
  const option = group?.options.find((o) => o.id === optionId);
  if (!group || !option) return null;
  if (!option.isAvailable) return { reason: "SOLD_OUT" };
  for (const [a, b] of config.conflicts) {
    const other = a === optionId ? b : b === optionId ? a : null;
    if (other && chosen.has(other)) {
      const name = config.groups.flatMap((g) => g.options).find((o) => o.id === other)?.name ?? "";
      if (group.maxSelect === 1 && group.options.some((o) => o.id === other)) continue;      // en un grupo excluyente la otra se va al elegir esta
      return { reason: "CONFLICT", other: name };
    }
  }
  if (group.maxSelect > 1 && group.options.filter((o) => chosen.has(o.id)).length >= group.maxSelect) return { reason: "MAX", max: group.maxSelect };
  return null;
}

/** Marca o desmarca una opción respetando las reglas de su grupo. */
export function toggleOption(config: EngineConfig, selections: readonly Selection[], optionId: string): Selection[] {
  const group = config.groups.find((g) => g.options.some((o) => o.id === optionId));
  const option = group?.options.find((o) => o.id === optionId);
  if (!group || !option) return [...selections];
  if (selections.some((s) => s.id === optionId)) {
    const inGroup = selections.filter((s) => group.options.some((o) => o.id === s.id)).length;
    if (inGroup <= group.minSelect || (option.isRequired && option.includedQuantity > 0)) return [...selections];
    return selections.filter((s) => s.id !== optionId);
  }
  if (blockedBy(config, selections, optionId)) return [...selections];
  const added: Selection = { id: optionId, quantity: Math.max(1, option.includedQuantity) };
  if (group.maxSelect === 1) { const siblings = new Set(group.options.map((o) => o.id)); return [...selections.filter((s) => !siblings.has(s.id)), added]; }
  return [...selections, added];
}
export const setQuantity = (selections: readonly Selection[], optionId: string, quantity: number): Selection[] => selections.map((s) => (s.id === optionId ? { ...s, quantity } : s));
export const setPlacement = (selections: readonly Selection[], optionId: string, placement: Placement): Selection[] => selections.map((s) => (s.id === optionId ? { ...s, placement } : s));

/** Evalúa una elección: filas (lo que cada opción suma o quita), precio unitario y errores de reglas. */
export function evaluate(config: EngineConfig, selections: readonly Selection[], productName: string): Evaluation {
  const errors: EngineError[] = [];
  const fail = (code: EngineError["code"], message: string, groupId?: string) => errors.push({ code, message, ...(groupId ? { groupId } : {}) });
  const index = new Map(config.groups.flatMap((g) => g.options.map((o) => [o.id, { group: g, option: o }] as const)));
  const chosen = new Map<string, Selection>();
  for (const s of selections) {
    if (s.quantity === 0) continue;
    if (!index.has(s.id) || chosen.has(s.id)) { fail("UNKNOWN", `Opción no válida para ${productName}`); continue; }
    chosen.set(s.id, s);
  }
  const rows: EngineRow[] = [];
  let extra = 0;
  for (const g of config.groups) {
    const picked = g.options.filter((o) => chosen.has(o.id));
    if (picked.length < g.minSelect) fail("MIN", g.minSelect === 1 ? `Falta elegir «${g.name}» en ${productName}` : `«${g.name}» requiere al menos ${g.minSelect} opciones en ${productName}`, g.id);
    if (picked.length > g.maxSelect) fail("MAX", `«${g.name}» admite como máximo ${g.maxSelect} ${g.maxSelect === 1 ? "opción" : "opciones"} en ${productName}`, g.id);
    for (const o of g.options) {
      const sel = chosen.get(o.id);
      if (!sel) {
        if (o.isRequired && o.includedQuantity > 0) fail("REQUIRED", `«${o.name}» no se puede quitar de ${productName}`, g.id);
        else if (o.includedQuantity > 0 && !(g.maxSelect === 1 && picked.length > 0)) rows.push({ optionId: o.id, groupName: g.name, optionName: /^sin /i.test(o.name) ? o.name : `Sin ${o.name}`, priceCents: 0, quantity: 1, isRemoval: true, placement: null });
        continue;
      }
      const { quantity } = sel;
      if (!o.isAvailable) fail("UNAVAILABLE", `Sin stock: ${o.name}`, g.id);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > o.maxQuantity) { fail("QUANTITY", `«${o.name}» admite como máximo ${o.maxQuantity} en ${productName}`, g.id); continue; }
      if (o.isRequired && quantity < o.includedQuantity) fail("REQUIRED", `«${o.name}» no se puede reducir en ${productName}`, g.id);
      const placement = sel.placement && sel.placement !== "WHOLE" ? sel.placement : null;
      if (placement && !g.allowHalves) fail("HALF", `«${o.name}» no se puede pedir por mitades en ${productName}`, g.id);
      let cents = Math.max(0, quantity - o.includedQuantity) * o.priceCents;
      if (placement) cents = Math.round(cents * config.halfFactor);
      extra += cents;
      rows.push({ optionId: o.id, groupName: g.name, optionName: o.name, priceCents: cents, quantity, isRemoval: false, placement });
    }
  }
  for (const [a, b] of config.conflicts) {
    const l = chosen.get(a), r = chosen.get(b);
    if (!l || !r) continue;
    const lp = l.placement ?? "WHOLE", rp = r.placement ?? "WHOLE";
    if (lp !== "WHOLE" && rp !== "WHOLE" && lp !== rp) continue;     // en mitades distintas no se tocan
    fail("CONFLICT", `«${index.get(a)!.option.name}» y «${index.get(b)!.option.name}» no van juntos en ${productName}`);
  }
  return { rows, unitPriceCents: config.basePriceCents + extra, errors };
}

/** Texto corto de lo elegido (para la comanda y el ticket): quitados primero, luego extras con cantidad y mitad. */
export function summarize(rows: readonly EngineRow[], max = 118): string {
  const parts = [...rows].sort((a, b) => Number(b.isRemoval) - Number(a.isRemoval)).filter((r) => r.isRemoval || r.priceCents > 0 || r.quantity > 1 || r.placement).map((r) => `${r.optionName}${!r.isRemoval && r.quantity > 1 ? ` ×${r.quantity}` : ""}${r.placement ? ` (${r.placement === "LEFT" ? "mitad izq." : "mitad der."})` : ""}`);
  const all = parts.join(" · ");
  return all.length <= max ? all : `${all.slice(0, max - 1)}…`;
}
/** Huella de una elección: dos platos iguales son la misma línea del carrito. */
export const selectionKey = (selections: readonly Selection[] | undefined): string => [...(selections ?? [])].filter((s) => s.quantity > 0).map((s) => `${s.id}*${s.quantity}${s.placement && s.placement !== "WHOLE" ? s.placement[0] : ""}`).sort().join(",");

/** Qué opciones y cuánto de cada insumo descuenta una elección (agrupado por insumo). Solo cuentan las elegidas; lo «quitado» no descuenta. */
export function consumptionOf(rows: readonly EngineRow[], consume: ReadonlyMap<string, { productId: string; qty: number }>): { productId: string; quantity: number }[] {
  const by = new Map<string, number>();
  for (const r of rows) { if (r.isRemoval) continue; const c = consume.get(r.optionId); if (c) by.set(c.productId, (by.get(c.productId) ?? 0) + Math.max(1, Math.ceil(c.qty * r.quantity * (r.placement ? 0.5 : 1)))); }
  return [...by].map(([productId, quantity]) => ({ productId, quantity }));
}
