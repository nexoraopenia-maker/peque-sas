// Recetas y fichas técnicas (lógica pura): qué se necesita para vender N unidades y qué falta.
export type RecipeInput = { ingredientId: string; quantity: number };

export function requirements(lines: RecipeInput[], quantitySold: number): { ingredientId: string; quantity: number }[] {
  return lines.map((l) => ({ ingredientId: l.ingredientId, quantity: l.quantity * quantitySold }));
}

export function shortages(required: { ingredientId: string; quantity: number }[], stocks: Map<string, number>): { ingredientId: string; missing: number }[] {
  return required.filter((r) => (stocks.get(r.ingredientId) ?? 0) < r.quantity).map((r) => ({ ingredientId: r.ingredientId, missing: r.quantity - (stocks.get(r.ingredientId) ?? 0) }));
}

/** Valida las líneas de una receta antes de guardarla: sin repetidos, cantidades enteras de 1 a 1 000 000, sin el propio producto y sin ingredientes que a su vez tengan receta. */
export function validateRecipe(productId: string, lines: RecipeInput[], ingredientsWithRecipe: Set<string>): string | null {
  if (lines.length === 0) return "La receta necesita al menos un ingrediente";
  if (lines.length > 60) return "Una receta admite hasta 60 ingredientes";
  const seen = new Set<string>();
  for (const l of lines) {
    if (!l.ingredientId) return "Elige el ingrediente de cada línea";
    if (l.ingredientId === productId) return "Un producto no puede ser ingrediente de sí mismo";
    if (seen.has(l.ingredientId)) return "Un ingrediente no puede repetirse en la misma receta";
    seen.add(l.ingredientId);
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 1_000_000) return "Las cantidades son enteros de 1 a 1 000 000 (en la unidad del ingrediente: g, ml, unidad…)";
    if (ingredientsWithRecipe.has(l.ingredientId)) return "Un ingrediente no puede tener a su vez una receta (las recetas no se anidan)";
  }
  return null;
}
